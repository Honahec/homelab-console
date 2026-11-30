#!/bin/sh
set -eu

# Before the layout migration the historical config archive already contains the rules.
if git cat-file -e "$1:homelab-schema.cue" 2>/dev/null; then
  git archive -o "$2/rules.tar" "$1" homelab-schema.cue homelab-outputs.cue
  tar -xf "$2/rules.tar" -C "$2"
  rm "$2/rules.tar"
fi
