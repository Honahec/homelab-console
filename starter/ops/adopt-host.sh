#!/bin/sh
set -eu

blob=$1
case "$blob" in ""|*[!a-zA-Z0-9+/=]*) exit 2 ;; esac
install -d -m 700 "$HOME/.ssh"
keys="$HOME/.ssh/authorized_keys"
if [ ! -e "$keys" ]; then
  install -m 600 /dev/null "$keys"
fi
entry="ssh-ed25519 $blob homelab-console"
if ! grep -Fqx "$entry" "$keys"; then
  printf '\n%s\n' "$entry" >> "$keys"
fi
