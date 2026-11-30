#!/bin/sh
set -eu

host=$1
case "$host" in ""|*[!a-z0-9-]*) exit 2 ;; esac
root=/srv/homelab
if [ -r "$root/current/compose.yaml" ]; then
  docker compose --project-name "homelab-$host" --env-file "$root/env/$host.env" -f "$root/current/compose.yaml" down --remove-orphans
elif [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=homelab-$host")" ]; then
  echo "The host has managed containers and no readable current release" >&2
  exit 1
fi
test -z "$(docker ps -aq --filter "label=com.docker.compose.project=homelab-$host")"
