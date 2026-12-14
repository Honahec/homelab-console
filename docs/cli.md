# Homelab CLI

**English** | [中文](cli.zh.md)

The `homelab` CLI connects to your deployed Homelab Console Worker to manage hosts, CUE configurations, pull requests, deployments, and encrypted host environment values from the terminal or from AI coding agents.

## Install

### Homebrew (macOS and Linux)

```sh
brew install Honahec/tap/homelab
```

### Arch Linux (AUR)

Once published to AUR, install `homelab-bin` with your AUR helper (for example `paru -S homelab-bin` or `yay -S homelab-bin`).

### Prebuilt archives or source

Download a prebuilt static archive for macOS, Linux, or Windows from [GitHub Releases](https://github.com/Honahec/homelab-console/releases/latest) (verified against `SHA256SUMS.txt`), or build from source with the Go version listed in `cli/go.mod`:

```sh
go -C cli install ./cmd/homelab
```

## Sign in and select a project

Interactive desktop login uses PKCE with a local loopback callback and your existing GitHub App sign-in on Homelab Console:

```sh
homelab auth login --console https://console.example.com
homelab project use owner/my-homelab
```

On headless machines or SSH sessions, use `--no-browser` to print the authorization URL and paste either the one-time code or full `--callback-url`, or supply an existing token via `HOMELAB_TOKEN` (or `homelab auth login --token ...`). Credentials are stored with mode `0600` in your user config directory (`~/.config/homelab/credentials.json` on Linux). When GitHub App user token expiration is enabled, both browser cookies and CLI Bearer tokens transparently renew near expiry via GitHub App refresh tokens (and you can also run `homelab auth refresh` manually).

## Agent-friendly design

- **Structured output**: Non-TTY stdout and `CI=1` automatically switch to JSON (`{ ok, data, meta, error, nextActions }`). Pass `--json` or `--output json|yaml|table|plain` explicitly, and use `--fields a,b.c` to keep context windows small.
- **Stream separation**: Data goes to `stdout`; progress and diagnostics go to `stderr`.
- **Semantic exit codes**:
  - `0` ok · `1` general error · `2` invalid arguments, missing `--yes`, or local CUE validation error · `3` auth missing/expired · `4` conflict (stale revision/head) · `5` permission denied · `6` remote deployment/workflow failed · `7` `--wait` timeout.
- **Self-description**:
  - `homelab describe [command...]` outputs the full command tree, flags, exit codes, and environment variables as JSON.
  - `homelab config schema` exports the live `#Host` JSON Schema from your project's CUE schema.
- **Safety guardrails**: Mutating config commands validate locally with the embedded CUE engine and support `--dry-run` unified diffs. Merging a pull request flagged with a `Breaking Major Upgrade` warning requires `--acknowledge-breaking`. Destructive operations (`change cancel`, `deploy cancel`, `host retire`, `host remove-unreachable`, `host cleanup-legacy`) require `--yes`.

## Common workflows

```sh
# Inspect inventory and services
homelab host list
homelab service list demo

# Pin a :latest image and preview the CUE diff before opening a PR
homelab service set-image demo web \
  --source ghcr.io/example/web:latest --resolve --wait \
  --target example/web:v2 --dry-run

# Apply a structured CUE patch and open a PR
homelab config patch demo --path hosts.demo.metadata \
  --set imageDelivery='"direct"' \
  --title "chore(demo): use direct image pulls"

# Merge a PR, filter history, diagnose failures, or roll back a host
homelab change list --state open --limit 10
homelab change merge 12 --wait --stream
homelab deploy list --host demo --limit 5
homelab deploy get 500
homelab deploy logs 500 --step-only
homelab deploy rollback demo --dry-run

# List, write, and read client-side age-encrypted host environment values
homelab env list demo
printf '%s' "$API_KEY" | homelab env set demo web API_KEY --value-stdin --wait
homelab env read demo --file web
```

`homelab env list` lists every key across authorized host and mounted service `.env` files (even when `service.env` is not explicitly declared in CUE). `homelab env read` redacts values by default (returning `set`, `length`, and `sha256Prefix`) so secrets are not printed into agent transcripts, and omitting `--keys` reads all keys in the target file. Use `--output-file secrets.json` to write mode `0600` directly to disk, or `--reveal` when plaintext output is explicitly needed.

## AI Agent Skill and MCP Server

Install the bundled Agent Skill (`SKILL.md`) for coding agents:

```sh
homelab agent install-skill
# Or print it directly:
homelab agent guide
```

Start the built-in stdio MCP server (`homelab mcp serve`) in any MCP client configuration:

```json
{
  "mcpServers": {
    "homelab": {
      "command": "homelab",
      "args": ["mcp", "serve"]
    }
  }
}
```
