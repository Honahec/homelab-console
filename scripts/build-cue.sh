#!/bin/sh
set -eu

node scripts/build-starter.mjs
generated=src/generated
mkdir -p "$generated"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
if [ "$(cue version 2>/dev/null | sed -n '1p')" != "cue version v0.17.0" ]; then
  GOBIN="$build_dir" go -C cue install cuelang.org/go/cmd/cue@v0.17.0
  PATH="$build_dir:$PATH"
fi
(
  cd starter
  cue def ./config -e '#Host' --out jsonschema
) > "$generated/host-schema.json"
cp "$(go -C cue env GOROOT)/lib/wasm/wasm_exec.js" "$generated/wasm_exec.js"
GOOS=js GOARCH=wasm go -C cue build -trimpath -ldflags="-s -w" -o "$build_dir/editor.wasm" .
gzip -n -c "$build_dir/editor.wasm" > "$build_dir/editor.wasm.gz"
rm -f "$generated"/editor.wasm.part-*
# Cloudflare temporary deployments cap each static asset at 5 MiB.
split -b 4194304 -a 3 "$build_dir/editor.wasm.gz" "$generated/editor.wasm.part-"
