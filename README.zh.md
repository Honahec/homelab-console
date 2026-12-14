# Homelab 控制台

[English](README.md) | **中文**

[![Release](https://img.shields.io/github/v/release/Honahec/homelab-console?display_name=tag)](https://github.com/Honahec/homelab-console/releases/latest)
[![Console checks](https://github.com/Honahec/homelab-console/actions/workflows/check.yml/badge.svg)](https://github.com/Honahec/homelab-console/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/github/license/Honahec/homelab-console)](LICENSE)

面向 VPS 与家用服务器的无代理 GitOps 容器管理平台。
使用强类型 CUE 声明每台服务器上的 Docker Compose 服务与 Caddy 路由，通过 GitHub PR 审查变更，并由 GitHub Actions 通过 SSH 完成部署——**即使服务器无法直连 Docker Hub 等镜像仓库，也能顺畅部署**。

[![部署到 Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Honahec/homelab-console/tree/latest)

[安装指南](docs/setup.zh.md) · [CLI 与 MCP 指南](docs/cli.zh.md) · [运维指南](docs/operations.zh.md) · [更新日志](CHANGELOG.md) · [版本发布](https://github.com/Honahec/homelab-console/releases)

![Homelab 控制台演示：多主机管理、Caddy 站点路由、浏览器内 CUE LSP 编辑器、PR 变更审查与部署历史](docs/assets/console-demo.gif)

---

## 核心特性

- **服务器免直连镜像仓库**：GitHub Actions 拉取固定摘要的镜像，仅将服务器缺失的镜像通过 SSH 增量传输过去，再由 Docker Compose 使用本地镜像启动（`pull_policy: never`）。网络通畅或配置了镜像代理的服务器也可切换为直连拉取。
- **无需常驻管理进程**：控制台运行在 Cloudflare Workers 上，部署通过 GitHub Actions 经 SSH 执行，目标服务器不安装额外常驻 Agent。
- **强类型 CUE 配置与浏览器内 LSP**：Web 控制台内置基于 WebAssembly 的 CUE 语言服务器，提供实时诊断、补全与格式化；提交 PR 前即可拦截无效服务引用、端口或配置错误。
- **私有仓库 GitOps 工作流**：使用 GitHub 登录即可创建或绑定私有仓库，在同一项目中统一管理服务器清单、PR 审查、部署记录与受管更新。
- **客户端 `age` 加密环境变量**：环境变量在浏览器或 CLI 本地完成 `age` 加密后再写入仓库，避免明文凭据进入提交历史或控制台存储。
- **同时为人工运维与 AI Agent 设计**：提供 Go CLI（`homelab`）、可安装的 Agent Skill 与内置 stdio MCP Server，默认支持结构化 JSON 输出、`--dry-run` diff 预览与读取密钥自动脱敏。

## 工作原理

```mermaid
flowchart LR
  Operator["Web 控制台 / CLI / AI Agent (MCP)"] --> Worker["Cloudflare Workers (Homelab 控制台)"]
  Worker -->|提交并审查 PR| Repo["GitHub 私有仓库 (config/*.cue)"]
  Repo -->|合并到 main| Actions["GitHub Actions (CUE 渲染 + 拉取镜像)"]
  Actions -->|SSH 传输镜像 + Docker Compose + Caddy| Server["VPS / 家用服务器 (无需常驻 Agent)"]
```

## 声明式 CUE 配置示例

每台服务器的配置保存在私有仓库的 `config/<host>.cue` 中。镜像强制固定到摘要或 `sha-<commit>`，端口默认仅绑定回环地址，Caddy 站点路由会在编辑时自动校验上游服务与网络：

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

## CLI、AI Agent Skill 与 MCP Server

在终端或 AI 编程助手中安全地管理主机、修改 CUE 配置、发起 PR、跟踪部署日志以及读写加密环境变量：

```sh
# 通过 Homebrew 安装（macOS / Linux）
brew install Honahec/tap/homelab

# 登录已部署的控制台并选择私有仓库
homelab auth login --console https://console.example.com
homelab project use owner/my-homelab

# 解析最新镜像摘要、预览 CUE 变更 diff 并准备提交 PR
homelab service set-image demo web \
  --source ghcr.io/example/web:latest --resolve --wait \
  --target example/web:v2 --dry-run
```

为 AI 编程助手安装内置 Skill 或接入 stdio MCP Server：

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

预编译安装包、AUR、无头环境登录与完整命令说明请见 [CLI 与 MCP 指南](docs/cli.zh.md)。

## 与常见方案的对比

| 能力 | Homelab 控制台 | Portainer / Dockge | Coolify / Dokploy | Ansible |
| --- | --- | --- | --- | --- |
| 服务器常驻 Agent | 无需 | 需要 | 需要 | 无需 |
| 服务器无法直连 Docker Hub 时部署 | 原生支持（Actions -> SSH） | 需手动处理 | 需手动处理 | 需自写 Playbook |
| GitOps PR 审查与历史 | 原生 | 部分 / 外部 | 部分 | 外部 |
| 强类型 Schema 校验（CUE） | 原生 + Web LSP | 否（纯 YAML） | 表单驱动 | YAML 语法检查 |
| 客户端加密环境变量（`age`） | 原生内置 | 服务端数据库 | 服务端数据库 | Ansible Vault |
| 原生 AI Agent CLI + MCP Server | 原生内置 | 否 | 否 | 否 |

## 快速开始

1. 点击上方 **部署到 Cloudflare** 按钮，将控制台 Worker 部署到你的 Cloudflare 账号。
2. 按照 [安装指南](docs/setup.zh.md) 配置 GitHub App，并创建或绑定用于存放配置的私有仓库。
3. 在控制台或通过 `homelab` CLI 添加第一台服务器，审查生成的 PR 并合并即可触发部署。

## 文档导航

- [安装指南](docs/setup.zh.md) — 首次部署、GitHub App 配置与更新已有控制台。
- [CLI 与 MCP 指南](docs/cli.zh.md) — 终端工作流、Agent Skill 与 MCP Server 配置。
- [运维指南](docs/operations.zh.md) — 特殊部署场景、镜像分发模式与故障排查。
- [开发指南](docs/development.zh.md) — 本地开发、校验命令与版本发布流程。

## 参与贡献

欢迎在 GitHub 上提交 [issue](https://github.com/Honahec/homelab-console/issues)、发起 [讨论](https://github.com/Honahec/homelab-console/discussions)，或在自己的 fork 中创建主题分支向 `Honahec/homelab-console:main` 发起 PR。
分享配置时，请使用示例域名与占位凭据。详见 [开发指南](docs/development.zh.md)。

[MIT 许可证](LICENSE) · [报告安全漏洞](SECURITY.md)
