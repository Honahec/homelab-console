#!/bin/sh
set -eu

key_blob=$1
case "$key_blob" in ""|*[!a-zA-Z0-9+/=]*) exit 2 ;; esac
keys="$HOME/.ssh/authorized_keys"
test -f "$keys" || exit 0
updated=$(mktemp "$HOME/.ssh/.keys.XXXXXX")
trap 'rm -f "$updated"' EXIT
awk -v key="$key_blob" '
  /^[[:space:]]*#/ { print; next }
  { for (i=1; i<=NF; i++) if ($i == key) next; print }
' "$keys" > "$updated"
chmod 600 "$updated"
mv "$updated" "$keys"
