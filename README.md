# Homelab Console

**English** | [中文](README.zh.md)

[![Release](https://img.shields.io/github/v/release/Honahec/homelab-console?display_name=tag)](https://github.com/Honahec/homelab-console/releases/latest)
[![Console checks](https://github.com/Honahec/homelab-console/actions/workflows/check.yml/badge.svg)](https://github.com/Honahec/homelab-console/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/github/license/Honahec/homelab-console)](LICENSE)

Agentless GitOps console for managing Docker Compose services across your VPS and home servers.
Define each server in typed CUE, review every change in a GitHub pull request, and deploy over SSH from GitHub Actions — even when your servers cannot reach Docker Hub or another image registry.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Honahec/homelab-console/tree/latest)

[Setup guide](docs/setup.md) · [CLI & MCP guide](docs/cli.md) · [Operations](docs/operations.md) · [Changelog](CHANGELOG.md) · [Releases](https://github.com/Honahec/homelab-console/releases)

![Homelab Console walkthrough showing Servers, Sites, in-browser CUE LSP editor, Change review PR diff, and Deployment history](docs/assets/console-demo.gif)

---

## Why Homelab Console

- **Works without direct registry access**: GitHub Actions pulls digest-pinned images and transfers only missing images over SSH, so Docker Compose starts from local images (`pull_policy: never`). Servers with direct access or an image proxy can pull directly when configured.
- **No always-on management agent**: The console runs on Cloudflare Workers and deploys through GitHub Actions over SSH. Nothing extra runs persistently on your servers.
- **Typed CUE configuration with in-browser LSP**: Edit host files in the web console with a WebAssembly CUE language server (diagnostics, completion, formatting) and strict closed-schema validation before opening a PR.
- **GitOps in your private repository**: Sign in with GitHub to create or connect a private repository that holds your server inventory, pull requests, deployment history, and managed updates.
- **Client-side encrypted secrets**: Host environment values are encrypted client-side with `age` before entering Git, keeping plaintext credentials out of commits and worker storage.
- **Built for both humans and AI coding agents**: Ships a Go CLI (`homelab`), an installable Agent Skill, and a built-in stdio MCP server with structured JSON output, dry-run unified diffs, and redacted secret reads.

## How it works

```mermaid
flowchart LR
  Operator["Web Console / CLI / AI Agent (MCP)"] --> Worker["Cloudflare Workers (Homelab Console)"]
  Worker -->|Open & review PR| Repo["Private GitHub Repo (config/*.cue)"]
  Repo -->|Merge to main| Actions["GitHub Actions (CUE render + image pull)"]
  Actions -->|SSH image transfer + Docker Compose + Caddy| Server["VPS / Home Server (no agent required)"]
```

## Declarative CUE configuration

Each server lives in `config/<host>.cue` in your private repository. Images are pinned by digest or `sha-<commit>`, ports default to loopback, and Caddy routes are validated against declared services and networks at edit time:

```cue
package homelab

hosts: "demo": {
	metadata: {
		name:          "Demo VPS"
		architecture:  "amd64"
		imageDelivery: "ssh"
	}
	restart: "unless-stopped"
	services: {
		"web": {
			image: {
				source: "ghcr.io/example/web@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
				target: "example/web:v1.2.0"
			}
			compose: {
				networks: ["edge"]
			}
		}
	}
	caddy: {
		email: "ops@example.com"
		sites: "app.example.com": {
			kind: "proxy"
			upstream: {
				service: "web"
				port:    8080
			}
		}
	}
}
```

## CLI, AI Agent Skill & MCP Server

Manage hosts, CUE patches, pull requests, deployments, and encrypted environment values from your terminal or from AI coding agents.

```sh
# Install on macOS or Linux via Homebrew
brew install Honahec/tap/homelab

# Sign in to your deployed console and select your private repo
homelab auth login --console https://console.example.com
homelab project use owner/my-homelab

# Resolve a tag to a pinned digest, preview the CUE diff, and open a PR
homelab service set-image demo web \
  --source ghcr.io/example/web:latest --resolve --wait \
  --target example/web:v2 --dry-run
```

Connect coding agents using the bundled Agent Skill or stdio MCP server:

```sh
homelab agent install-skill
```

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

See the [CLI & MCP guide](docs/cli.md) for prebuilt archives, AUR, headless login, and full command reference.

## How it compares

| Capability | Homelab Console | Portainer / Dockge | Coolify / Dokploy | Ansible |
| --- | --- | --- | --- | --- |
| Always-on server agent | None | Required | Required | None |
| Deploy without Docker Hub access on server | Built-in (Actions -> SSH) | Manual | Manual | Custom playbook |
| GitOps PR review & history | Native | Partial / External | Partial | External |
| Typed schema validation (CUE) | Native + Web LSP | No (raw YAML) | Form-based | YAML lint |
| Client-side encrypted env vars (`age`) | Built-in | Server-side DB | Server-side DB | Ansible Vault |
| Native AI Agent CLI + MCP server | Built-in | No | No | No |

## Getting started

1. Click **Deploy to Cloudflare** above to deploy the console Worker to your Cloudflare account.
2. Follow the [Setup guide](docs/setup.md) to configure your GitHub App and connect or create your private homelab repository.
3. Add your first server in the console or with `homelab`, review the generated PR, and merge to deploy.

## Documentation

- [Setup guide](docs/setup.md) — First-time installation, GitHub App setup, and updating an existing console.
- [CLI & MCP guide](docs/cli.md) — Terminal workflows, Agent Skill, and MCP server configuration.
- [Operations guide](docs/operations.md) — Special deployments, image delivery modes, and troubleshooting.
- [Developer guide](docs/development.md) — Local development, test commands, and release workflow.

## Contributing

Open an [issue](https://github.com/Honahec/homelab-console/issues), start a [discussion](https://github.com/Honahec/homelab-console/discussions), or send a pull request from a topic branch in your fork to `Honahec/homelab-console:main`.
Use example domains and placeholder credentials when sharing configuration. See the [Developer guide](docs/development.md).

[MIT license](LICENSE) · [Report a security vulnerability](SECURITY.md)
