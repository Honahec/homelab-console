#!/bin/sh
set -eu

identity=/srv/homelab/env/age.identity
if ! command -v age-keygen >/dev/null; then
  if ! command -v apt-get >/dev/null || [ "$(id -u)" != 0 ]; then
    echo "The existing host needs the age package" >&2
    exit 1
  fi
  export DEBIAN_FRONTEND=noninteractive
  apt-get update >&2
  apt-get install -y age >&2
fi
if [ ! -e "$identity" ]; then
  temp=$(mktemp /srv/homelab/env/.identity.XXXXXX)
  trap 'rm -f "$temp"' EXIT
  age-keygen > "$temp" 2>/dev/null
  chmod 600 "$temp"
  mv "$temp" "$identity"
fi
age-keygen -y "$identity"
