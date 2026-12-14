---
name: homelab-cli
description: Operate a Homelab Console installation and private homelab repository safely via the `homelab` CLI (CUE config validation & patching, image digest pinning, PR changes, deployments with diagnosis, host lifecycle, and client-side encrypted env vars).
---

# Homelab CLI Agent Guide

Use the `homelab` CLI to manage servers, services, CUE configurations, pull requests, deployments, and encrypted host environment variables through a deployed Homelab Console Worker.

## Output & Exit Code Contract

- Non-TTY stdout automatically outputs structured JSON (`{ "ok": true|false, "data": ..., "meta": { "project", "revision", "requestId" }, "error": ..., "nextActions": [...] }`).
- Force JSON explicitly with `--output json` and keep context lean with `--fields a,b.c`.
- Never expect interactive prompts in non-TTY mode; pass required flags and `--yes` for destructive actions.
- Semantic exit codes:
  - `0`: success
  - `2`: invalid arguments, missing flag/confirmation, or local CUE schema validation error
  - `3`: authentication missing or expired (`homelab auth login`)
  - `4`: conflict / stale revision or head SHA (refresh `homelab config get` or `homelab change get` and retry)
  - `5`: insufficient GitHub permissions
  - `6`: remote deployment or workflow failure (inspect `error.details` / `preview.reason` / `preview.evidence`)
  - `7`: `--wait` deadline exceeded (resume with `homelab deploy watch <run-id>`)

## Discovery

- Inspect any command and its flags as JSON: `homelab describe [command...]`
- Inspect the live CUE `#Host` JSON Schema: `homelab config schema`

## Standard Safe Workflows

### 1. Check Session & Inventory
```sh
homelab auth status
homelab host list
homelab service list <host>
```

### 2. Upgrade a Service Image Safely
```sh
# Preview exact CUE diff & validate locally before creating a PR
homelab service set-image <host> <service> \
  --source ghcr.io/org/app:latest --resolve --wait \
  --target org/app:v1.2.3 \
  --title "chore(<host>): update <service> image" \
  --dry-run

# Submit the PR (omit --dry-run)
homelab service set-image <host> <service> \
  --source ghcr.io/org/app:latest --resolve --wait \
  --target org/app:v1.2.3 \
  --title "chore(<host>): update <service> image"
```

### 3. Edit Host CUE Configuration
```sh
# Pull current CUE, edit, validate locally, dry-run diff, then submit
homelab config get <host> --raw > /tmp/<host>.cue
homelab change create <host> --file /tmp/<host>.cue --title "feat(<host>): ..." --dry-run
homelab change create <host> --file /tmp/<host>.cue --title "feat(<host>): ..."
```

### 4. Merge, Deploy & Diagnose Failures
```sh
homelab change get <pr>
homelab change merge <pr> --wait --stream
# Or redeploy an existing host revision:
homelab deploy run <host> --wait --stream
# Inspect concise diagnosis first before reading raw logs:
homelab deploy get <run-id>
homelab deploy logs <run-id> --job <job-id> --step-only
```

### 5. Secret Hygiene for Environment Variables
- Never put plaintext secrets in shell arguments when avoidable: prefer `--value-stdin`, `--value-file`, or `--from-env VAR`.
- `homelab env read <host> --file <service> --keys KEY1,KEY2` returns redacted state (`set`, `length`, `sha256Prefix`) by default so secrets do not leak into agent transcripts. Pass `--reveal` only when explicitly required, or `--output-file` to write mode `0600` directly to disk.
