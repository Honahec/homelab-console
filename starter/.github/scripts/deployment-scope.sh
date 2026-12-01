#!/bin/bash
# Print the host IDs affected between two trees, or null for shared deployment files.
set -euo pipefail
git diff --name-only --no-renames -z "$1" "$2" -- \
  config homelab-schema.cue homelab-outputs.cue cue.mod cmd/homelab ops go.mod go.sum \
  .github/scripts .github/actions/validate-stack .github/workflows/deploy.yml |
  jq -Rsc '
    split("\u0000") | map(select(length > 0)) |
    if all(.[]; test("^config/[a-z][a-z0-9]*(-[a-z0-9]+)*\\.cue$") and
                . != "config/schema.cue" and . != "config/outputs.cue")
    then map(ltrimstr("config/") | rtrimstr(".cue"))
    else null end'
