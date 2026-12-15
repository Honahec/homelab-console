#!/bin/bash
set -eu

case "$BOOTSTRAP_USER" in *[!a-zA-Z0-9_-]*) exit 2 ;; esac
TARGET_USER=${TARGET_USER:-homelab}
case "$TARGET_USER" in -*|*[!a-zA-Z0-9_-]*) exit 2 ;; esac
if [ "${HOST_PRIVILEGE:-direct}" = sudo ]; then remote_sudo="sudo -n "; else remote_sudo=""; fi
: "${HOST_FINGERPRINT:?}" "${SSH_HOST:?}" "${SSH_PORT:?}" "${DEPLOY_KEY:?}"
keydir=$(mktemp -d)
trap 'rm -r "$keydir"' EXIT
deploy_key="$keydir/deploy"
umask 077
printf '%s\n' "$DEPLOY_KEY" > "$deploy_key"
sh .github/scripts/configure-ssh.sh "$SSH_HOST" "$SSH_PORT" "$HOST_FINGERPRINT" "$deploy_key" "$keydir"
deploy_blob=$(ssh-keygen -y -f "$deploy_key" | awk '{print $2}')
connect() {
  identity=$1
  username=$2
  shift 2
  ssh -F "$keydir/config" -i "$identity" -p "$SSH_PORT" -l "$username" "$SSH_HOST" "$@"
}

case "$OPERATION" in
  bootstrap)
    initial="$keydir/initial"
    printf '%s\n' "$BOOTSTRAP_KEY" > "$initial"
    initial_blob=$(ssh-keygen -y -f "$initial" | awk '{print $2}')
    if recipient=$(connect "$deploy_key" homelab 'docker info >/dev/null && docker compose version >/dev/null && age-keygen -y /srv/homelab/env/age.identity' </dev/null 2>/dev/null); then
      if connect "$initial" "$BOOTSTRAP_USER" true </dev/null 2>/dev/null; then
        connect "$initial" "$BOOTSTRAP_USER" "sh -s -- $initial_blob" < ops/revoke-host-key.sh
      fi
    else
      if [ "$BOOTSTRAP_USER" = root ]; then admin=""; else admin="sudo -n "; fi
      connect "$initial" "$BOOTSTRAP_USER" "${admin}sh -s -- $HOST_PROFILE $HOST_ID $deploy_blob" < ops/bootstrap-host.sh
      recipient=$(connect "$deploy_key" homelab 'docker info >/dev/null && docker compose version >/dev/null && age-keygen -y /srv/homelab/env/age.identity' </dev/null)
      connect "$initial" "$BOOTSTRAP_USER" "sh -s -- $initial_blob" < ops/revoke-host-key.sh
    fi
    jq -n --arg host "$HOST_ID" --arg revision "$GITHUB_SHA" --arg recipient "$recipient" \
      '{host:$host,revision:$revision,state:"bootstrapped",recipient:$recipient}' > "$RUNNER_TEMP/host-result.json"
    ;;
  adopt)
    initial="$keydir/initial"
    printf '%s\n' "$BOOTSTRAP_KEY" > "$initial"
    connect "$initial" "$TARGET_USER" "${remote_sudo}docker info >/dev/null && ${remote_sudo}docker compose version" </dev/null
    connect "$initial" "$TARGET_USER" "sh -s -- $deploy_blob" < ops/adopt-host.sh
    recipient=$(connect "$deploy_key" "$TARGET_USER" "${remote_sudo}sh -s" < ops/host-env-identity.sh)
    jq -n --arg host "$HOST_ID" --arg revision "$GITHUB_SHA" --arg recipient "$recipient" \
      '{host:$host,revision:$revision,state:"adopted",recipient:$recipient}' > "$RUNNER_TEMP/host-result.json"
    ;;
  environment)
    test -n "$ENVIRONMENT_PAYLOAD"
    connect "$deploy_key" "$TARGET_USER" "${remote_sudo}bash -o pipefail -c 'candidate=\$(readlink -f /srv/homelab/candidate); cli=\$(dirname \"\$candidate\")/homelab; age --decrypt --identity /srv/homelab/env/age.identity | \"\$cli\" write-env --host $HOST_ID --revision $GITHUB_SHA --config \"\$candidate\"'" <<< "$ENVIRONMENT_PAYLOAD"
    jq -n --arg host "$HOST_ID" --arg revision "$GITHUB_SHA" \
      '{host:$host,revision:$revision,state:"environment_written"}' > "$RUNNER_TEMP/host-result.json"
    ;;
  read-environment)
    test -n "$ENVIRONMENT_PAYLOAD"
    connect "$deploy_key" "$TARGET_USER" "${remote_sudo}sh -eu -c 'candidate=\$(readlink -f /srv/homelab/candidate); test \"\${candidate##*/}\" = $HOST_ID; exec \"\${candidate%/*}/homelab\" export-env --config \"\$candidate\"'" \
      <<< "$ENVIRONMENT_PAYLOAD" > "$keydir/environment.age"
    jq -n --arg host "$HOST_ID" --arg revision "$GITHUB_SHA" --rawfile ciphertext "$keydir/environment.age" \
      '{host:$host,revision:$revision,ciphertext:$ciphertext}' > "$RUNNER_TEMP/environment-result.json"
    ;;
  setup-tunnel)
    test -n "$ENVIRONMENT_PAYLOAD"
    connect "$deploy_key" "$TARGET_USER" "${remote_sudo}bash -o pipefail -c 'candidate=\$(readlink -f /srv/homelab/candidate); cli=\$(dirname \"\$candidate\")/homelab; age --decrypt --identity /srv/homelab/env/age.identity | \"\$cli\" write-tunnel-tokens --host $HOST_ID --revision $GITHUB_SHA'" <<< "$ENVIRONMENT_PAYLOAD"
    host_arch=$(connect "$deploy_key" "$TARGET_USER" "${remote_sudo}sh -eu -c 'if command -v cloudflared >/dev/null 2>&1 || [ -x /srv/homelab/bin/cloudflared ]; then echo present; else uname -m; fi'" </dev/null)
    if [ "$host_arch" != present ]; then
      case "$host_arch" in
        x86_64|amd64) cf_arch=amd64 ;;
        aarch64|arm64) cf_arch=arm64 ;;
        *)
          echo "Unsupported CPU architecture for automatic cloudflared install: $host_arch" >&2
          exit 1
          ;;
      esac
      curl -fsSL --connect-timeout 15 --max-time 120 \
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${cf_arch}" \
        -o "$keydir/cloudflared"
      connect "$deploy_key" "$TARGET_USER" "${remote_sudo}sh -eu -c 'mkdir -p /srv/homelab/bin && tmp=\$(mktemp /srv/homelab/bin/.cloudflared.XXXXXX) && trap \"rm -f \\\"\$tmp\\\"\" EXIT && cat > \"\$tmp\" && chmod 0755 \"\$tmp\" && mv \"\$tmp\" /srv/homelab/bin/cloudflared && trap - EXIT'" < "$keydir/cloudflared"
    fi
    connect "$deploy_key" "$TARGET_USER" "${remote_sudo}sh -s -- $HOST_ID" < ops/setup-tunnel.sh
    jq -n --arg host "$HOST_ID" --arg revision "$GITHUB_SHA" \
      '{host:$host,revision:$revision,state:"tunnel_configured"}' > "$RUNNER_TEMP/host-result.json"
    ;;
  retire)
    connect "$deploy_key" "$TARGET_USER" "${remote_sudo}sh -s -- $HOST_ID" < ops/retire-host.sh
    connect "$deploy_key" "$TARGET_USER" "sh -s -- $deploy_blob" < ops/revoke-host-key.sh
    jq -n --arg host "$HOST_ID" --arg revision "$GITHUB_SHA" \
      '{host:$host,revision:$revision,state:"retired"}' > "$RUNNER_TEMP/host-result.json"
    ;;
  *)
    echo "Unsupported lifecycle operation" >&2
    exit 2
    ;;
esac
