#!/bin/sh
set -eu

node scripts/build-starter.mjs
generated=src/generated
mkdir -p "$generated"
if [ "$(cue version | sed -n '1p')" != "cue version v0.17.0" ]; then
  printf '%s\n' "CUE v0.17.0 is required" >&2
  exit 1
fi
(
  cd starter
  cue def ./config -e '#Host' --out jsonschema
) > "$generated/host-schema.json"
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$generated/wasm_exec.js"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
GOOS=js GOARCH=wasm go -C cue build -trimpath -ldflags="-s -w" -o "$build_dir/editor.wasm" .
gzip -n -c "$build_dir/editor.wasm" > "$build_dir/editor.wasm.gz"
rm -f "$generated"/editor.wasm.part-*
# Cloudflare temporary deployments cap each static asset at 5 MiB.
split -b 4194304 -a 3 "$build_dir/editor.wasm.gz" "$generated/editor.wasm.part-"
