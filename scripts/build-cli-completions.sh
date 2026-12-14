#!/bin/sh
set -eu

out="cli/.completions"
rm -rf "$out"
mkdir -p "$out"

bin=$(mktemp)
trap 'rm -f "$bin"' EXIT

go -C cli build -o "$bin" ./cmd/homelab
"$bin" completion bash > "$out/homelab.bash"
"$bin" completion zsh > "$out/homelab.zsh"
"$bin" completion fish > "$out/homelab.fish"
