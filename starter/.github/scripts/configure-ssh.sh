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
if ! ssh-keyscan -T 10 -p "$port" -t ed25519,ecdsa,rsa "$host" > "$observed" 2>/dev/null; then
  ssh-keyscan -T 10 -p "$port" -t ed25519 "$host" > "$observed" 2>/dev/null
fi
if [ -n "$fingerprint" ]; then
  matched=$(mktemp)
  trap 'rm "$observed" "$matched"' EXIT
  while IFS= read -r entry; do
    case "$entry" in ""|\#*) continue ;; esac
    reported=$(printf '%s\n' "$entry" | ssh-keygen -lf - | awk '{print $2}')
    if [ "$reported" = "$fingerprint" ]; then
      printf '%s\n' "$entry" >> "$matched"
    fi
  done < "$observed"
  if [ ! -s "$matched" ]; then
    echo "SSH host key fingerprint does not match" >&2
    exit 1
  fi
  install -m 600 "$matched" "$ssh_dir/known_hosts"
else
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
