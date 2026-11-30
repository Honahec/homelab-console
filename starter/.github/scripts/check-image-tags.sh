#!/bin/sh
set -eu

generated=$1
base=$2
if [ -z "$base" ] || [ "$base" = "0000000000000000000000000000000000000000" ]; then
  exit 0
fi
git fetch --no-tags --depth=1 origin "$base"
if ! git cat-file -e FETCH_HEAD:cue.mod/module.cue; then exit 0; fi
before=$(mktemp -d)
trap 'rm -r "$before"' EXIT
git archive FETCH_HEAD config cue.mod | tar -xf - -C "$before"
sh .github/scripts/export-base-rules.sh FETCH_HEAD "$before"
cue -C "$before" export ./config -e outputs --out json > "$before/outputs.json"

for directory in "$generated/"*; do
  [ -d "$directory" ] || continue
  host=${directory##*/}
  jq -r --arg host "$host" '.[$host].images // ""' "$before/outputs.json" > "$before/images.txt"
  if [ -s "$directory/images.txt" ]; then
    awk -F '[|]' '
      FILENAME == ARGV[1] && NF == 2 { old[$2] = $1; next }
      NF == 2 {
        if (($2 in old && old[$2] != $1) || ($2 in current && current[$2] != $1)) {
          print "Use a new deployment tag for " $2 " on " host > "/dev/stderr"
          failed = 1
        }
        current[$2] = $1
      }
      END { exit failed }
    ' host="$host" "$before/images.txt" "$directory/images.txt"
  fi
done
