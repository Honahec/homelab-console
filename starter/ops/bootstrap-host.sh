#!/bin/sh
set -eu

profile=$1
host=$2
deploy_pub=$3
case "$host" in ""|*[!a-z0-9-]*) exit 2 ;; esac
case "$deploy_pub" in ""|*[!a-zA-Z0-9+/=]*) exit 2 ;; esac
test "$(id -u)" = 0
. /etc/os-release
test "$ID" = "$profile"
test "$(dpkg --print-architecture)" = amd64
case "$profile/$VERSION_CODENAME" in
  debian/bookworm|debian/trixie|ubuntu/jammy|ubuntu/noble|ubuntu/resolute) ;;
  *) echo "This Linux release is outside the supported bootstrap profiles" >&2; exit 1 ;;
esac
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl age
if ! docker compose version >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  install -d -m 755 /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$profile/gpg" -o /etc/apt/keyrings/docker.asc
  chmod 644 /etc/apt/keyrings/docker.asc
  cat > /etc/apt/sources.list.d/homelab-docker.sources <<DOCKER
Types: deb
URIs: https://download.docker.com/linux/$profile
Suites: $VERSION_CODENAME
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
DOCKER
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker
docker info >/dev/null
docker compose version
if ! id homelab >/dev/null 2>&1; then
  useradd --create-home --user-group --shell /bin/sh homelab
fi
usermod -a -G docker homelab
if command -v loginctl >/dev/null 2>&1; then
  loginctl enable-linger homelab 2>/dev/null || true
fi
root=/srv/homelab
install -d -m 750 -o homelab -g "$(id -gn homelab)" "$root" "$root/releases" "$root/runtime" "$root/env"
if [ ! -e "$root/env/$host.env" ]; then
  install -m 600 -o homelab -g "$(id -gn homelab)" /dev/null "$root/env/$host.env"
fi
if [ ! -e "$root/env/age.identity" ]; then
  identity=$(mktemp "$root/env/.identity.XXXXXX")
  trap 'rm -f "$identity"' EXIT
  age-keygen > "$identity" 2>/dev/null
  install -m 600 -o homelab -g "$(id -gn homelab)" "$identity" "$root/env/age.identity"
fi
home=$(getent passwd homelab | cut -d: -f6)
install -d -m 700 -o homelab -g "$(id -gn homelab)" "$home/.ssh"
keys="$home/.ssh/authorized_keys"
if [ ! -e "$keys" ]; then
  install -m 600 -o homelab -g "$(id -gn homelab)" /dev/null "$keys"
fi
entry="ssh-ed25519 $deploy_pub homelab-console-$host"
if ! grep -Fqx "$entry" "$keys"; then
  printf '\n%s\n' "$entry" >> "$keys"
fi
