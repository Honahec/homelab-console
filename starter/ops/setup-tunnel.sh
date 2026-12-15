#!/bin/sh
set -eu

host_id=${1:?host ID is required}
case "$host_id" in
  *[!a-z0-9-]*|""|-*|*-)
    echo "Invalid host ID" >&2
    exit 1
    ;;
esac

if ! command -v systemctl >/dev/null 2>&1; then
  echo "setup-tunnel requires systemd" >&2
  exit 1
fi

candidate=$(readlink -f /srv/homelab/candidate)
cli="$(dirname "$candidate")/homelab"
if [ ! -x "$cli" ]; then
  echo "Host candidate CLI not found. Deploy the host first." >&2
  exit 1
fi

find_cloudflared() {
  if command -v cloudflared >/dev/null 2>&1; then
    command -v cloudflared
    return 0
  fi
  if [ -x /srv/homelab/bin/cloudflared ]; then
    echo /srv/homelab/bin/cloudflared
    return 0
  fi
  return 1
}

if ! cloudflared_bin=$(find_cloudflared); then
  echo "cloudflared binary not found on host" >&2
  exit 1
fi

run_user=$(id -un)
run_group=$(id -gn)
use_sudo=""

run_priv() {
  if [ -n "$use_sudo" ]; then
    sudo -n "$@"
  else
    "$@"
  fi
}

install_system_units() {
  reader_bin=$1
  cf_bin=$2
  svc_user=$3
  svc_group=$4

  {
    printf '[Unit]\nDescription=Homelab Environment Reader\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\n'
    if [ -n "$svc_user" ]; then
      printf 'User=%s\nGroup=%s\n' "$svc_user" "$svc_group"
    fi
    printf 'ExecStart=%s serve-env --host %s --token-file /srv/homelab/env/.reader-token\n' "$reader_bin" "$host_id"
    printf 'Restart=on-failure\nRestartSec=3\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\n\n[Install]\nWantedBy=multi-user.target\n'
  } | run_priv tee /etc/systemd/system/homelab-env-reader.service >/dev/null

  {
    printf '[Unit]\nDescription=Homelab Cloudflare Tunnel\nAfter=network-online.target homelab-env-reader.service\nWants=network-online.target\n\n[Service]\nType=simple\n'
    if [ -n "$svc_user" ]; then
      printf 'User=%s\nGroup=%s\n' "$svc_user" "$svc_group"
    fi
    printf 'ExecStart=%s tunnel --no-autoupdate run --token-file /srv/homelab/env/.tunnel-token\n' "$cf_bin"
    printf 'Restart=on-failure\nRestartSec=5\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\n\n[Install]\nWantedBy=multi-user.target\n'
  } | run_priv tee /etc/systemd/system/homelab-cloudflared.service >/dev/null

  run_priv systemctl daemon-reload
  run_priv systemctl enable homelab-env-reader.service homelab-cloudflared.service
  run_priv systemctl restart homelab-env-reader.service homelab-cloudflared.service

  attempt=0
  while [ "$attempt" -lt 10 ]; do
    if run_priv systemctl is-active --quiet homelab-env-reader.service && run_priv systemctl is-active --quiet homelab-cloudflared.service; then
      return 0
    fi
    attempt=$((attempt + 1))
    sleep 1
  done

  echo "Tunnel services did not become active in time" >&2
  run_priv systemctl status homelab-env-reader.service homelab-cloudflared.service --no-pager >&2 || true
  return 1
}

if [ "$(id -u)" = 0 ]; then
  install -m 0755 "$cli" /usr/local/bin/homelab-env-reader
  if [ "$cloudflared_bin" = /srv/homelab/bin/cloudflared ]; then
    install -m 0755 /srv/homelab/bin/cloudflared /usr/local/bin/cloudflared
    cloudflared_bin=/usr/local/bin/cloudflared
  fi
  install_system_units /usr/local/bin/homelab-env-reader "$cloudflared_bin" "" ""
  exit 0
fi

mkdir -p /srv/homelab/bin
install -m 0755 "$cli" /srv/homelab/bin/homelab-env-reader

if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  use_sudo=1
  install_system_units /srv/homelab/bin/homelab-env-reader "$cloudflared_bin" "$run_user" "$run_group"
  exit 0
fi

# Unprivileged fallback for hosts without passwordless sudo (e.g. bootstrapped homelab user)
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
unit_dir="${HOME}/.config/systemd/user"
mkdir -p "$unit_dir"

cat > "${unit_dir}/homelab-env-reader.service" <<EOF
[Unit]
Description=Homelab Environment Reader
After=network-online.target

[Service]
Type=simple
ExecStart=/srv/homelab/bin/homelab-env-reader serve-env --host ${host_id} --token-file /srv/homelab/env/.reader-token
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF

cat > "${unit_dir}/homelab-cloudflared.service" <<EOF
[Unit]
Description=Homelab Cloudflare Tunnel
After=network-online.target homelab-env-reader.service

[Service]
Type=simple
ExecStart=${cloudflared_bin} tunnel --no-autoupdate run --token-file /srv/homelab/env/.tunnel-token
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF

if command -v loginctl >/dev/null 2>&1; then
  loginctl enable-linger "$run_user" 2>/dev/null || true
fi

systemctl --user daemon-reload
systemctl --user enable homelab-env-reader.service homelab-cloudflared.service
systemctl --user restart homelab-env-reader.service homelab-cloudflared.service

attempt=0
while [ "$attempt" -lt 10 ]; do
  if systemctl --user is-active --quiet homelab-env-reader.service && systemctl --user is-active --quiet homelab-cloudflared.service; then
    exit 0
  fi
  attempt=$((attempt + 1))
  sleep 1
done

echo "User tunnel services did not become active in time" >&2
systemctl --user status homelab-env-reader.service homelab-cloudflared.service --no-pager >&2 || true
exit 1
