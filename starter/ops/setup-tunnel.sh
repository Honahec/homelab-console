#!/bin/sh
set -eu

host_id=${1:?host ID is required}
case "$host_id" in
  *[!a-z0-9-]*|""|-*|*-)
    echo "Invalid host ID" >&2
    exit 1
    ;;
esac

if [ "$(id -u)" != 0 ]; then
  echo "setup-tunnel requires root privileges" >&2
  exit 1
fi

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

install -m 0755 "$cli" /usr/local/bin/homelab-env-reader

if ! command -v cloudflared >/dev/null 2>&1; then
  case "$(uname -m)" in
    x86_64|amd64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    *)
      echo "Unsupported CPU architecture for automatic cloudflared install: $(uname -m)" >&2
      exit 1
      ;;
  esac
  tmp=$(mktemp /tmp/cloudflared.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$tmp"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$tmp" "$url"
  else
    echo "Neither curl nor wget is available to install cloudflared" >&2
    exit 1
  fi
  install -m 0755 "$tmp" /usr/local/bin/cloudflared
  rm -f "$tmp"
  trap - EXIT
fi

cloudflared_bin=$(command -v cloudflared)

cat > /etc/systemd/system/homelab-env-reader.service <<EOF
[Unit]
Description=Homelab Environment Reader
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/homelab-env-reader serve-env --host ${host_id} --token-file /srv/homelab/env/.reader-token
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/homelab-cloudflared.service <<EOF
[Unit]
Description=Homelab Cloudflare Tunnel
After=network-online.target homelab-env-reader.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=${cloudflared_bin} tunnel --no-autoupdate run --token-file /srv/homelab/env/.tunnel-token
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable homelab-env-reader.service homelab-cloudflared.service
systemctl restart homelab-env-reader.service homelab-cloudflared.service

attempt=0
while [ "$attempt" -lt 10 ]; do
  if systemctl is-active --quiet homelab-env-reader.service && systemctl is-active --quiet homelab-cloudflared.service; then
    exit 0
  fi
  attempt=$((attempt + 1))
  sleep 1
done

echo "Tunnel services did not become active in time" >&2
systemctl status homelab-env-reader.service homelab-cloudflared.service --no-pager >&2 || true
exit 1
