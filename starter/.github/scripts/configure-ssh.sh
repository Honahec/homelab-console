#!/bin/sh
set -eu

host=$1
port=$2
fingerprint=$3
keyfile=$4
ssh_dir=${5:-"$HOME/.ssh"}
case "$host" in
  ""|-*|*[!a-zA-Z0-9.:-]*) echo "Invalid SSH host" >&2; exit 1 ;;
esac
case "$port" in
  ""|*[!0-9]*) echo "Invalid SSH port" >&2; exit 1 ;;
esac
test "$port" -gt 0
test "$port" -le 65535
test -s "$keyfile"
install -d -m 700 "$ssh_dir"
observed=$(mktemp)
trap 'rm "$observed"' EXIT

scan_host_keys() {
  ssh-keyscan -T 10 -p "$port" -t "$1" "$host" > "$observed" 2>/dev/null
}

match_pinned_key() {
  while IFS= read -r entry; do
    case "$entry" in ""|\#*) continue ;; esac
    reported=$(printf '%s\n' "$entry" | ssh-keygen -l -E sha256 -f - | awk '{print $2}')
    if [ "$reported" = "$fingerprint" ]; then
      printf '%s\n' "$entry"
    fi
  done < "$observed" > "$matched"
  test -s "$matched"
}

if [ -n "$fingerprint" ]; then
  matched=$(mktemp)
  trap 'rm "$observed" "$matched"' EXIT
  # Each key type opens a connection. Probe one at a time to reduce MaxStartups drops.
  for retry_delay in 0 3; do
    if [ "$retry_delay" -gt 0 ]; then
      sleep "$retry_delay"
    fi
    for key_type in ed25519 ecdsa rsa; do
      if ! scan_host_keys "$key_type"; then
        printf 'SSH host key scan returned no %s key\n' "$key_type" >&2
        continue
      fi
      if match_pinned_key; then
        break 2
      fi
    done
  done
  if [ ! -s "$matched" ]; then
    echo "SSH host key fingerprint does not match" >&2
    exit 1
  fi
  install -m 600 "$matched" "$ssh_dir/known_hosts"
else
  if ! scan_host_keys ed25519,ecdsa,rsa; then
    scan_host_keys ed25519
  fi
  install -m 600 "$observed" "$ssh_dir/known_hosts"
fi
cat > "$ssh_dir/config" <<CONFIG
Host *
    BatchMode yes
    IdentitiesOnly yes
    StrictHostKeyChecking yes
    ConnectTimeout 15
    UserKnownHostsFile $ssh_dir/known_hosts
CONFIG
chmod 600 "$ssh_dir/config"
