# Homelab CLI

[English](cli.md) | **中文**

`homelab` CLI 连接到你已部署的 Homelab 控制台 Worker，方便你在终端或 AI 编程 Agent 中管理主机、CUE 配置、变更 PR、部署任务和端到端加密的主机环境变量。

## 安装

### Homebrew（macOS 与 Linux）

```sh
brew install Honahec/tap/homelab
```

### Arch Linux（AUR）

发布到 AUR 后，可通过 AUR 助手安装 `homelab-bin`（例如 `paru -S homelab-bin` 或 `yay -S homelab-bin`）。

### 预编译压缩包或源码构建

从 [GitHub Releases](https://github.com/Honahec/homelab-console/releases/latest) 下载对应平台（macOS、Linux、Windows）的预编译静态压缩包（可对照 `SHA256SUMS.txt` 校验），或使用 `cli/go.mod` 指定版本的 Go 从源码构建：

```sh
go -C cli install ./cmd/homelab
```

## 登录与选择项目

在桌面环境中，登录采用 PKCE 与本机回环回调，直接复用控制台已有的 GitHub App 登录流程：

```sh
homelab auth login --console https://console.example.com
homelab project use owner/my-homelab
```

在无浏览器环境或 SSH 会话中，可使用 `--no-browser` 输出授权链接并粘贴一次性授权码或完整回调链接（`--callback-url`），或通过环境变量 `HOMELAB_TOKEN`（及 `homelab auth login --token ...`）提供令牌。凭据以 `0600` 权限保存在用户配置目录中（Linux 下为 `~/.config/homelab/credentials.json`）。当 GitHub App 启用了用户令牌过期机制时，浏览器 Cookie 和 CLI Bearer 令牌都会在临近过期时借助 refresh token 透明续期，也可以手动执行 `homelab auth refresh`。

## Agent 友好特性

- **结构化输出**：标准输出不是终端（非 TTY）或设置了 `CI=1` 时，默认自动输出 JSON（`{ ok, data, meta, error, nextActions }`）。也可通过 `--json` 或 `--output json|yaml|table|plain` 显式指定，并用 `--fields a,b.c` 裁剪字段以节省上下文窗口。
- **输出流分离**：结构化数据严格输出到 `stdout`，进度与诊断信息输出到 `stderr`。
- **语义化退出码**：
  - `0` 成功 · `1` 一般错误 · `2` 参数错误、缺少 `--yes` 或本地 CUE 校验失败 · `3` 未登录或会话过期 · `4` 并发冲突（revision/head 过时） · `5` 权限不足 · `6` 远端部署或工作流失败 · `7` `--wait` 等待超时。
- **自描述能力**：
  - `homelab describe [command...]` 以 JSON 输出完整命令树、参数、退出码与环境变量说明。
  - `homelab config schema` 导出当前项目 CUE Schema 对应的 `#Host` JSON Schema。
- **安全护栏**：所有配置变更命令都会先用内嵌 CUE 引擎在本地完成校验，并支持 `--dry-run` 预览统一 diff；若 PR 审查包含 `Breaking Major Upgrade` 主版本破坏性升级警告，合并时必须显式传入 `--acknowledge-breaking`；破坏性操作（`change cancel`、`deploy cancel`、`host retire`、`host remove-unreachable`、`host cleanup-legacy`）必须显式传入 `--yes`。

## 常用工作流

```sh
# 查看主机清单与服务
homelab host list
homelab service list demo

# 解析 :latest 镜像摘要并先用 --dry-run 预览 CUE 差异
homelab service set-image demo web \
  --source ghcr.io/example/web:latest --resolve --wait \
  --target example/web:v2 --dry-run

# 结构化修改 CUE 字段并打开 PR
homelab config patch demo --path hosts.demo.metadata \
  --set imageDelivery='"direct"' \
  --title "chore(demo): use direct image pulls"

# 合并 PR、按条件过滤历史、查看故障诊断或一键回滚主机配置
homelab change list --state open --limit 10
homelab change merge 12 --wait --stream
homelab deploy list --host demo --limit 5
homelab deploy get 500
homelab deploy logs 500 --step-only
homelab deploy rollback demo --dry-run

# 客户端 age 加密列出、写入与读取主机环境变量
homelab env list demo
printf '%s' "$API_KEY" | homelab env set demo web API_KEY --value-stdin --wait
homelab env read demo --file web
```

`homelab env list` 会列出主机及所有已挂载服务 `.env` 文件中的全部键名（即使 CUE 中未显式声明 `service.env` 也可查看）。`homelab env read` 默认对密钥脱敏（仅返回 `set`、`length` 和 `sha256Prefix`），省略 `--keys` 时会读取该文件的全部键，避免密文意外进入 Agent 对话记录。如需保存明文，可使用 `--output-file secrets.json` 以 `0600` 权限写入本地文件，或仅在确有必要时显式传入 `--reveal`。

## AI Agent Skill 与 MCP 服务

一键安装内置的 Agent Skill（`SKILL.md`）：

```sh
homelab agent install-skill
# 或直接打印内容：
homelab agent guide
```

也可以在任意支持 MCP 的客户端中直接启用内置 stdio MCP 服务（`homelab mcp serve`）：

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
