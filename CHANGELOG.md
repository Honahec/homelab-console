# Changelog

## v3.5.3

<!-- private-deployment-files: false -->

### English

- Preserve existing `vpc_service` bindings from the active Worker version during `scripts/deploy.mjs` deployments so console upgrades no longer clear Cloudflare Tunnel VPC Service bindings (`HOMELAB_ENV_*`).

### 中文

- 在 `scripts/deploy.mjs` 部署前自动从当前线上 Worker 版本继承已有的 `vpc_service` 绑定，避免升级控制台时覆盖清空 Cloudflare Tunnel 的 VPC Service 绑定（`HOMELAB_ENV_*`）。

## v3.5.2

<!-- private-deployment-files: false -->

### English

- Allow Cloudflare Tunnel direct environment reads when the private repository's `production` environment uses a deployment branch policy that explicitly permits `main` (while continuing to fall back to Actions when required reviewers, wait timers, custom protection rules, or non-`main` branch policies are active).
- Display an explicit enabled status badge on configured hosts in **Servers → Host settings** so operators can immediately see that direct Cloudflare Tunnel environment reads are active.

### 中文

- 当私有仓库的 `production` 环境仅配置了允许 `main` 分支的部署分支策略（且无审批人、等待时间或自定义保护规则）时，放行 Cloudflare Tunnel 直连读取环境变量。
- 在「服务器 → 主机设置」中为已配置的主机明确展示「已启用 Cloudflare Tunnel 直连」状态徽标，便于直观确认直连已生效。

## v3.5.1

<!-- private-deployment-files: true -->

### English

- Fix `setup-tunnel` for hosts using `privilege: "direct"` (non-root accounts with passwordless `sudo` or unprivileged `systemd --user` services with linger enabled during host bootstrap).
- Download `cloudflared` on the GitHub Actions runner and transfer it to the host over SSH when missing, preventing stalls on hosts with slow or restricted access to GitHub.
- To apply these fixes in an existing private project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 修复 `setup-tunnel` 在 `privilege: "direct"` 非 root 主机上因要求 root 权限而失败的问题：支持免密 `sudo` 安装系统服务，以及无 `sudo` 账号回退为 `systemd --user` 服务（并在主机初始化时默认启用 linger）。
- 当目标主机未安装 `cloudflared` 时，改为在 GitHub Actions runner 上下载并通过 SSH 传输到主机，避免国内或受限网络主机直连 GitHub 下载卡住。
- 现有私库如需应用此修复，请在升级 Homelab 控制台时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。

## v3.5.0

<!-- private-deployment-files: true -->

### English

- Automate Cloudflare Tunnel and Workers VPC setup for direct host environment reads from **Servers → Host settings** using a one-time Cloudflare API token (never stored), showing the planned actions and estimated host resource footprint before authorization.
- Add the `setup-tunnel` Starter host lifecycle operation (`homelab write-tunnel-tokens` and `ops/setup-tunnel.sh`) to receive `age`-encrypted Tunnel and reader tokens and configure `homelab-env-reader` and `homelab-cloudflared` systemd services on managed hosts.
- Separate required and optional steps in the setup guide, document host resource usage for optional features, and expand the README with architecture, CUE examples, CLI/MCP overview, and interactive console demo previews.
- Update JavaScript, CLI Go SDK, and GitHub Actions dependencies.
- To enable automated Cloudflare Tunnel setup in an existing private project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 在「服务器 → 主机设置」中新增 Cloudflare Tunnel 与 Workers VPC 直连自动配置流程，使用一次性 Cloudflare API 令牌（不保存），并在授权前清晰展示将执行的操作清单与预计主机资源占用。
- 在 Starter 中新增 `setup-tunnel` 主机运维操作（`homelab write-tunnel-tokens` 与 `ops/setup-tunnel.sh`），通过主机 `age` 公钥端到端加密下发 Tunnel 与读取令牌，并自动安装启动 `homelab-env-reader` 与 `homelab-cloudflared` systemd 服务。
- 在安装指南中明确区分必选与可选配置并补充可选功能的主机资源占用说明，同时完善 README 架构说明、CUE 示例、CLI/MCP 概览与控制台交互预览。
- 更新 JavaScript、CLI Go SDK 与 GitHub Actions 依赖版本。
- 现有私库如需启用自动配置 Cloudflare Tunnel，请在升级 Homelab 控制台时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。

## v3.4.0

<!-- private-deployment-files: true -->

### English

- Automatically renew GitHub App sessions for both browser cookies and CLI Bearer tokens via GitHub App refresh tokens (with sliding cookie renewal, transparent `X-Homelab-Refreshed-Token` rotation, `homelab auth refresh`, and `homelab auth login --callback-url`).
- List and read all authorized host and service environment files — including services that mount `/srv/homelab/env/<app>.env` without declaring `service.env` in CUE — across the console UI, `homelab env list`, `homelab env read` (now allowing omitted `--keys`), and MCP (`homelab_env_list`).
- Capture container health and tail logs on `docker compose up --wait` failures in the Starter deployment runner, surface container-level error evidence in console diagnostics, retry transient GitHub Actions 404 races on freshly dispatched runs, and add `--limit`, `--host`, and `--status`/`--state` filters to `homelab deploy list` and `homelab change list`.
- Warn on SemVer major image upgrades (`Breaking Major Upgrade`) in image-review PR comments while aggregating intervening `vX.0.0` release notes, and guard CLI/MCP merges with `--acknowledge-breaking` (`acknowledgeBreaking`).
- Support declarative `uid`, `gid`, and `mode` fields on `bind` mounts in CUE (`#Mount`) so deployments idempotently create directories and reconcile permissions and ownership before starting containers.
- Support reading historical CUE snapshots (`GET /api/config?revision=<sha>`) and add one-command host rollback (`homelab deploy rollback <host> [--to <sha>] [--dry-run]` and MCP `homelab_deploy_rollback`).
- To enable undeclared service `.env` listing, container failure log diagnostics, major-upgrade release notes aggregation, and bind mount `uid`/`gid`/`mode` reconciliation in an existing project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 借助 GitHub App refresh token 为浏览器会话与 CLI Bearer 令牌提供透明自动续期（浏览器滑动续签 Cookie，CLI 通过 `X-Homelab-Refreshed-Token` 自动轮换落盘），并新增 `homelab auth refresh` 与 `homelab auth login --callback-url`。
- 在 Homelab 控制台界面、`homelab env list`、`homelab env read`（现支持省略 `--keys` 读取整个文件）及 MCP（`homelab_env_list`）中列出并读取全部已授权的主机与服务环境变量文件，包括已挂载 `/srv/homelab/env/<app>.env` 但未在 CUE 中声明 `service.env` 的服务。
- 在 Starter 部署器中于 `docker compose up --wait` 失败时自动采集容器健康状态与末尾日志并在控制台故障诊断中展示，修复刚触发部署的短暂 404 竞态，并为 `homelab deploy list` 与 `homelab change list` 新增 `--limit`、`--host` 与 `--status`/`--state` 过滤参数。
- 在镜像审查 PR 评论中为跨主版本升级添加 `Breaking Major Upgrade` 警告并自动聚合所跨越的 `vX.0.0` 发布说明；CLI 与 MCP 合并此类 PR 时需显式传入 `--acknowledge-breaking`（`acknowledgeBreaking`）。
- 在 CUE `#Mount` 的 `bind` 挂载中支持声明式 `uid`、`gid` 与 `mode` 字段，在启动容器前幂等创建目录并校正权限与属主。
- 支持读取历史提交的 CUE 配置快照（`GET /api/config?revision=<sha>`），并新增一键主机回滚命令 `homelab deploy rollback <host> [--to <sha>] [--dry-run]` 与 MCP 工具 `homelab_deploy_rollback`。
- 现有项目如需启用未声明服务 `.env` 键列举、容器失败日志采集、跨主版本发布说明聚合以及 `bind` 挂载 `uid`/`gid`/`mode` 对账，请在升级控制台时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。

## v3.3.1

<!-- private-deployment-files: false -->

### English

- Fix the GoReleaser Homebrew Tap and AUR credential template format so tagged releases automatically publish the `homelab` Cask to `Honahec/homebrew-tap` and advance the `latest` install branch.

### 中文

- 修复 GoReleaser 中 Homebrew Tap 与 AUR 凭据模板写法，确保标签发布时自动同步 `homelab` Cask 到 `Honahec/homebrew-tap` 并推进 `latest` 安装分支。

## v3.3.0

<!-- private-deployment-files: false -->

### English

- Add the user-facing, agent-friendly `homelab` CLI and built-in stdio MCP server (`homelab mcp serve`) under `cli/`. It connects to your deployed Homelab Console Worker with an embedded CUE v0.17.0 validation and AST editing engine, `--dry-run` unified diffs, non-TTY JSON output with semantic exit codes, `--wait --stream` deployment watching and diagnosis, client-side `age` and `nacl` secret encryption, `homelab describe`, and an installable Agent Skill (`homelab agent install-skill`). [CLI guide](https://github.com/Honahec/homelab-console/blob/v3.3.0/docs/cli.md)
- Add browser-approved PKCE CLI authorization and Bearer token authentication in the console Worker so `homelab auth login` reuses your existing GitHub App sign-in without configuring additional Worker secrets.
- Publish cross-platform static CLI archives (`SHA256SUMS.txt` and shell completions) on GitHub Releases and sync the Homebrew Cask to `Honahec/homebrew-tap` (`brew install Honahec/tap/homelab`).

### 中文

- 新增面向用户与 AI Agent 的 `homelab` CLI 及内置 stdio MCP 服务（`homelab mcp serve`，位于 `cli/`）。它连接到已部署的 Homelab 控制台 Worker，内置 CUE v0.17.0 校验与 AST 结构化编辑、`--dry-run` 统一差异预览、非 TTY 自动 JSON 输出与语义化退出码、`--wait --stream` 部署追踪与故障诊断、客户端 `age` 与 `nacl` 加密、`homelab describe` 自描述及可安装的 Agent Skill（`homelab agent install-skill`）。[CLI 指南](https://github.com/Honahec/homelab-console/blob/v3.3.0/docs/cli.zh.md)
- 在控制台 Worker 中新增浏览器确认的 PKCE CLI 授权与 Bearer 令牌认证，`homelab auth login` 直接复用已有的 GitHub App 登录流程，无需新增 Worker 密钥。
- 在 GitHub Releases 自动发布多平台静态 CLI 压缩包（含 `SHA256SUMS.txt` 与 shell 补全），并同步更新 Homebrew Tap `Honahec/homebrew-tap`（`brew install Honahec/tap/homelab`）。

## v3.2.0

<!-- private-deployment-files: true -->

### English

- Configure how each host receives container images in **Host settings** or when adding a server (`metadata.imageDelivery`). Choose **Transfer over SSH** (`ssh`, default) or **Pull on server** (`direct`) to pull missing images directly on the host with temporary registry credentials passed over SSH stdin (`GHCR_TOKEN`/`GITHUB_TOKEN`, optional `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN`, and optional `REGISTRY_CREDENTIALS`).
- In direct pull mode, optionally set a per-host **Registry proxy** (`metadata.imageProxy`, such as `hub.example.com`) so the host pulls `<proxy>/<source>` for all upstream images while keeping canonical image addresses in CUE.
- Private deployment workflows now avoid running `Validate` again on pushes to `main`, cache CUE `v0.17.0` and Go build outputs across runs, reuse the built `homelab` CLI across host deploy jobs, and batch remote image checks into a single SSH call.
- To use direct server pulls, a registry proxy, and the workflow speedups in an existing project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 可在「主机设置」或添加服务器时按主机配置镜像传输方式（`metadata.imageDelivery`）：默认「通过 SSH 传输」（`ssh`），或选择「在服务器直接拉取」（`direct`），仅针对缺失镜像所属仓库通过 SSH 标准输入传入临时凭据（`GHCR_TOKEN`/`GITHUB_TOKEN`、可选 `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` 与 `REGISTRY_CREDENTIALS`）并由服务器直接拉取。
- 服务器直接拉取模式下可配置主机级「镜像代理地址」（`metadata.imageProxy`，例如 `hub.example.com`），统一从 `<代理>/<上游镜像>` 拉取全部上游镜像，同时在 CUE 中保留原始镜像地址。
- 优化私库部署工作流：`Validate` 仅在 PR 时触发以避免推送 `main` 时重复运行，缓存 CUE `v0.17.0` 与 Go 构建产物，各主机部署任务直接复用 `validate` 阶段编译的 `homelab` CLI，并将远端镜像检查合并为单次 SSH 调用。
- 现有项目如需启用服务器直接拉取、镜像代理及工作流提速，请在升级控制台时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。

## v3.1.7

<!-- private-deployment-files: false -->

### English

- Reading host environment values through GitHub Actions continues while the run is queued. The console checks that the completed run belongs to the request before returning its encrypted result.
- After an environment write, the service page clears the write notice and its redeploy button when you submit a redeploy for the same host or when a later deployment completes successfully for that host.

### 中文

- 通过 GitHub Actions 读取主机环境变量时，控制台会在任务排队期间继续等待，并在任务完成后核对归属，再返回加密结果。
- 写入环境变量后，同一主机的重新部署提交成功，或后续自动部署成功时，服务页会收起写入提示和旁边的重新部署按钮。

## v3.1.6

<!-- private-deployment-files: false -->

### English

- In a service’s **Mounts** tab, select `volume` and choose **New volume**. The form selects the new volume automatically. Staging the mount adds the volume to the host draft so other services on that host can use it.

### 中文

- 在服务的「挂载」页选择 `volume`，即可点击「新建卷」。新建的卷会自动选中，暂存后卷声明和挂载会一起写入主机草稿，同一主机上的其他服务也可以选用这个卷。

## v3.1.5

<!-- private-deployment-files: true -->

### English

- The console Worker can look up private GHCR `:latest` digests directly. Set `GHCR_USERNAME` and a `GHCR_TOKEN` secret with `read:packages` in the Worker. The matching GitHub account can use the token after signing in. The bound project's Actions workflow remains available when it has access to the package.
- Read live host environment values through a Cloudflare Tunnel and Workers VPC Service. The host encrypts the result for the browser. To enable direct reads in an existing project, merge the Starter migration PR, deploy the host, and configure the reader and Worker binding. Protected `production` environments and unavailable direct connections continue to use Actions. [Setup guide](https://github.com/Honahec/homelab-console/blob/v3.1.5/docs/setup.md#read-host-environment-values-over-cloudflare-tunnel)

### 中文

- 控制台 Worker 可直接查询私有 GHCR 镜像的 `:latest` 摘要。在 Worker 上设置 `GHCR_USERNAME` 和具有 `read:packages` 权限的 `GHCR_TOKEN` 密钥。匹配的 GitHub 账号登录后即可使用该令牌。绑定项目的 Actions 工作流仍可用自己的凭据查询有权访问的镜像包。
- 控制台可通过 Cloudflare Tunnel 和 Workers VPC Service 读取主机环境变量，主机会为浏览器加密读取结果。现有项目需合并 Starter 迁移 PR、部署主机，再配置主机读取服务和 Worker 绑定。受保护的 `production` 环境或直连不可用时仍走 Actions。[配置指南](https://github.com/Honahec/homelab-console/blob/v3.1.5/docs/setup.zh.md#通过-cloudflare-tunnel-读取主机环境变量)

## v3.1.4

<!-- private-deployment-files: true -->

### English

- In **Services → Environment variables**, Homelab Console shows inline Compose constants directly and adds **Read host values** to display current values from the host’s environment files in plain text. Declared values are encrypted on the host for the current browser tab, and **Edit** prefills the dialog with the last value you read.
- To read live environment values in an existing project, request a Starter migration PR from the console during or after the upgrade, review and merge it, and let the host deploy the updated release.

### 中文

- 在「服务 → 环境变量」中，Homelab 控制台现可直接显示 Compose 固定值；点击「读取主机值」可明文查看主机环境文件中的当前值。主机会为当前浏览器标签页加密已声明的值，点击「编辑」时弹窗会预填上次读取的值。
- 现有项目如需读取实时环境变量值，请在升级时或升级后通过控制台创建 Starter 迁移 PR，审阅合并并等待主机部署更新后的版本。

## v3.1.3

<!-- private-deployment-files: true -->

### English

- Homelab Console can pin private GHCR images with `:latest` to their SHA-256 digest when you add a service or update an image. GitHub Actions in the bound project uses the same GHCR credentials as deployment.
- To enable private GHCR lookups in an existing project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 添加服务或更新镜像时，Homelab 控制台可以将私有 GHCR 镜像的 `:latest` 标签固定到 SHA-256 摘要。绑定项目中的 GitHub Actions 使用与部署相同的 GHCR 凭据查询摘要。
- 现有项目如需启用私有 GHCR 查询，请在升级时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。

## v3.1.2

<!-- private-deployment-files: true -->

### English

- **Deployment history** shows host redeployments and queued change batches as **Submitted** immediately. The status updates when GitHub Actions lists the run.
- The host page labels the action **Redeploy this host**. New manual runs identify the target host or show **Redeploy all active hosts** in the title. To get these titles in an existing private project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 「部署历史」会立即将主机重新部署任务和已入队的批量变更显示为「已提交」，并在 GitHub Actions 返回运行记录后更新状态。
- 主机页面的操作按钮改为「重新部署此主机」。新的手动运行会在标题中显示目标主机，或显示「重新部署所有启用的主机」。现有私有项目如需使用新的标题，请在升级时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。

## v3.1.1

<!-- private-deployment-files: true -->

### English

- **Deployment history** can recover verified results from completed jobs when the deployment summary is missing. The Starter now also records the outcome of single-host deployments. To apply the workflow fix to an existing private project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.
- The console reuses CUE snapshots and completed deployment results, reduces Worker CPU usage when reading GitHub data, and loads host status faster.
- The **Console update** dialog renders release notes as Markdown, including links, code blocks and tables.

### 中文

- 「部署历史」在缺少汇总报告时，可从已完成的作业中恢复已验证的部署结果。Starter 现可记录单主机部署的结果。现有私有项目如需应用工作流修复，请在升级时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。
- 控制台复用 CUE 配置快照和已完成的部署结果，降低读取 GitHub 数据时的 Worker CPU 用量，并加快主机状态加载。
- 「控制台更新」弹窗支持以 Markdown 显示版本说明，包括链接、代码块和表格。

## v3.1.0

<!-- private-deployment-files: false -->

### English

- The service **CUE** tab highlights syntax, suggests fields and values from the project’s CUE schema, and marks errors by line. Select **Format and stage** to add your edit to the host draft. If a service spans multiple declarations, edit it in the host’s **CUE** tab.
- Docker Hub `:latest` lookups can authenticate with your Docker Hub account. To enable this, add your Docker ID as `DOCKERHUB_USERNAME` and a read-only personal access token as `DOCKERHUB_TOKEN` in the console Worker’s secrets.

### 中文

- 服务的「CUE」页签支持语法高亮，按项目的 CUE 规则提供字段和值的补全建议，并标记出错行。点击「格式化并暂存」可将改动加入主机草稿。如果服务由多段声明组成，请在主机的「CUE」页签编辑。
- 查询 Docker Hub 镜像的 `:latest` 标签时可使用 Docker Hub 账号认证。要启用认证，请在控制台 Worker 的密钥设置中，将 `DOCKERHUB_USERNAME` 设为 Docker ID，将 `DOCKERHUB_TOKEN` 设为只读个人访问令牌。

## v3.0.1

<!-- private-deployment-files: true -->

### English

- Queue a single configuration PR or a selection from **Change review**. The workflow validates the combined configuration before updating `main`. If your Starter predates deployment queuing, you can merge changes in GitHub until you apply the Starter migration.
- **Deployment history** shows verified and partial deployments, hosts waiting for environment variables, and the target and last verified revisions. Deployment and host operations queue per host. If a deployment fails after updating Caddy’s configuration, the Starter restores the previous Caddy configuration.
- Search the request timeline in **Operation log** and select a call to inspect its result and timing. Host setup and retirement results are scoped to the current host registration when a host name is reused.
- To apply the deployment fixes in an existing private project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 可在「变更审查」中将单个或多个配置 PR 加入部署队列。工作流会先验证合并后的配置，再更新 `main`。若现有 Starter 尚未支持部署队列，可在应用 Starter 迁移前通过 GitHub 合并变更。
- 「部署历史」会显示已验证、部分部署和等待环境变量等结果，以及目标提交和最近一次验证通过的提交。部署和主机操作按主机排队。如果更新 Caddy 配置后部署失败，Starter 会恢复上一次的 Caddy 配置。
- 可在「操作日志」中搜索请求时间线，选择一条调用查看结果和耗时。重复使用主机名时，控制台只显示当前注册对应的主机初始化和退役结果。
- 现有私有项目如需应用部署修复，请在升级时或升级后通过控制台创建 Starter 迁移 PR，审阅后合并。

## v3.0.0

<!-- private-deployment-files: false -->

### English

- **Breaking:** Project operation logs and request traces now use Cloudflare Workers Observability. Before upgrading, set the console Worker secrets `OBSERVABILITY_ACCOUNT_ID` to your Cloudflare account ID and `OBSERVABILITY_API_TOKEN` to a token with **Workers Observability Write** on that account. The upgrade permanently clears operation logs stored in the old Durable Object. After upgrading, expand **Request trace** in the operation log to inspect spans, durations and errors.
- Paste `KEY=value` lines from a dotenv file into the service environment form to fill multiple fields at once. Draft values are visible while you edit them.
- Fixed a redirect handling issue that prevented the console Worker from resolving public Docker Hub and GHCR `:latest` images to digests.

### 中文

- **破坏性变更：** 项目操作日志和请求追踪现由 Cloudflare Workers Observability 提供。升级前，请在控制台 Worker 的密钥设置中，将 `OBSERVABILITY_ACCOUNT_ID` 设为 Cloudflare 账户 ID，将 `OBSERVABILITY_API_TOKEN` 设为对该账户具有 **Workers Observability Write** 权限的令牌。升级会永久清除旧 Durable Object 中的操作日志。升级后，可在操作日志中展开请求追踪，查看各步骤的耗时和错误。
- 在服务环境变量表单中粘贴 dotenv 文件里的多行 `KEY=value`，即可一次填入多个字段。编辑草稿时可直接查看变量值。
- 修复了控制台 Worker 处理重定向时导致 Docker Hub 和 GHCR 公开镜像的 `:latest` 标签无法解析为摘要的问题。

## v2.3.0

<!-- private-deployment-files: true -->

### English

- Queue multiple configuration PRs from **Change review** and follow the batch in **Deployment history**, even after closing the console. The workflow waits for required checks and reviews, validates the combined configuration, then updates `main` once. A conflict or a new commit on a queued PR stops the batch before merge.
- Changes to individual host configurations deploy only the affected active hosts. Shared deployment changes apply to all active hosts. If a host already has an open console PR, the console directs you to that PR before you submit another change.
- When adding a service or updating its image, enter `:latest` for a public Docker Hub or GHCR image to pin it to the current SHA-256 digest. The console suggests an editable deployment tag based on the image name and a short hash.
- To enable batch deployment and host-specific deploys in an existing private project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 可在变更审查页将多个配置 PR 加入同一批次，关闭控制台后仍可在部署历史中查看进度。工作流会等待各 PR 通过所需检查和审阅，验证合并后的配置，再一次性更新 `main`。如有合并冲突，或已入队的 PR 有了新提交，整批变更会在合并前停止。
- 修改主机配置时，只部署受影响的活跃主机。修改共享部署文件时，会部署所有活跃主机。如果某台主机已有待处理的控制台 PR，再次提交变更时，控制台会引导你先查看已有 PR。
- 添加服务或更新镜像时，输入 Docker Hub 或 GHCR 公开镜像的 `:latest` 标签，即可将镜像固定到当前的 SHA-256 摘要。控制台会根据镜像名称和短哈希填入部署标签，也可手动修改。
- 现有私有项目如需启用批量部署和按主机部署，请在升级 Homelab 控制台时或升级后，通过控制台创建 Starter 迁移 PR，审阅后合并。

## v2.2.1

<!-- private-deployment-files: false -->

### English

- Cancel an active deployment on `main` from deployment history.
- For recognized deployment failures, the failed step now shows a likely cause, a suggested check and the matching log line. Expand the step output to see highlighted errors and warnings in context.
- Host status now reads all pages of GitHub production environment variables so it can find the host’s encryption key even when it appears on a later page.

### 中文

- 可在部署历史中取消 `main` 分支上尚未结束的部署。
- 对于能够识别的部署故障，失败步骤会显示可能的原因、建议检查的项目和对应的日志行。展开步骤输出即可查看高亮的错误、警告及其上下文。
- 查询主机状态时，控制台会读取 GitHub 生产环境变量的所有分页，即使主机加密公钥出现在后续页面也能找到。

## v2.2.0

<!-- private-deployment-files: true -->

### English

- Add environment variables when creating a service or from an existing service’s environment list. You can edit staged values before opening the configuration PR. The browser encrypts initial values with the registered host key, and deployment fills only missing keys before containers start.
- To enable initial values in an existing private project, request a Starter migration PR from the console during or after the upgrade, then review and merge it.
- Filter the project operation log for failures and use the request ID to find a failed action. GitHub errors include permission hints when available. Deployment history shows the first failed step in each failed job and identifies known causes such as an SSH fingerprint mismatch or insufficient disk space.
- The language selector on the sign-in page now lines up with the logo.

### 中文

- 创建服务时或在已有服务的环境变量列表中都可以添加变量。创建配置 PR 前，可以修改已暂存的值。浏览器使用已注册的主机密钥加密初始值，部署时会在容器启动前补齐缺少的变量。
- 现有私有项目如需使用变量初始值，可在升级 Homelab 控制台时或升级后，通过控制台创建 Starter 迁移 PR，审阅后合并。
- 在项目操作日志中可筛选失败记录，按请求 ID 定位出错的操作。GitHub 返回权限信息时，控制台会提示所需权限。部署历史会列出每个失败作业中最先出错的步骤，并提示 SSH 指纹不匹配、磁盘空间不足等已识别的原因。
- 登录页的语言选择器现已与标志对齐。

## v2.1.4

<!-- private-deployment-files: true -->

### English

- Homelab Console now opens in English. Choose **中文** to switch to Simplified Chinese. Your browser remembers the choice, and forms, error messages and release notes follow the selected language.
- Browse older deployments in pages of 30. On narrow screens, service settings tabs scroll horizontally. The stage button is disabled when the current tab has no edits.
- The Starter deployment workflow updates the actions that download generated configuration and sign in to the container registry. To apply these updates to an existing private project, request a migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- Homelab 控制台现在默认使用英文。选择 **中文** 即可切换到简体中文，浏览器会记住选择。表单、错误提示和版本说明都会随所选语言切换。
- 部署历史现在每页显示 30 条记录，可翻页查看更早的部署。窄屏上可横向滚动服务设置页签。当前页签没有改动时，暂存按钮会禁用。
- Starter 部署工作流更新了用于下载生成的配置和登录容器镜像仓库的 GitHub Actions。现有私有项目可在升级控制台时或升级后，通过控制台创建迁移 PR，审阅并合并后生效。

## v2.1.3

<!-- private-deployment-files: false -->

### English

- Service settings mark edited fields with a pencil and staged fields with a check. Stage network and port changes together, or restore a single tab from the committed configuration while keeping drafts in other tabs.
- Switching settings or staging one section preserves unfinished edits elsewhere. If an environment write fails to submit, retry with the encrypted value without entering it again.
- Deployment history and change reviews are easier to read, and service selection takes less space on mobile.

### 中文

- 服务设置用铅笔标记编辑中的字段，用勾号标记已暂存的字段。网络和端口可以一起暂存，也可以单独将某个页签恢复到配置文件中的值，保留其他页签的草稿。
- 切换设置或暂存某一部分时，会保留其他位置尚未暂存的输入。环境变量写入请求提交失败后，可以使用已加密的值重试，无需重新输入。
- 调整了部署记录和变更审阅的字号与排版，手机上的服务选择器也更紧凑。

## v2.1.2

<!-- private-deployment-files: true -->

### English

- Stage changes across services, sites and host settings in one host draft. Refresh the same browser tab to resume, then review the combined diff and open one pull request.
- Service settings now use six compact tabs with on-demand field help. The console confirms host shutdown and restores the selected service, change review or deployment when you refresh. Submitted deployment and environment-write tasks remain traceable when navigating away.
- The Starter skips superseded deployments before remote operations and lets GitHub Actions finish successfully. To apply this to an existing project, request its migration PR from the console during or after the upgrade, then review and merge it.

### 中文

- 同一台主机的多个服务、站点和主机设置可以分次暂存。在同一浏览器标签页刷新可恢复草稿，核对累计差异后可统一创建一个变更 PR。
- 服务设置分为六个紧凑页签，字段说明按需查看。停止主机服务前会要求确认。刷新可回到选中的服务、变更审阅或部署详情，切换页面后也能继续跟踪已提交的部署和环境变量写入任务。
- Starter 会在操作服务器前跳过已被新版取代的部署，GitHub Actions 将该次运行记为成功。现有项目可在升级控制台时或升级后通过控制台创建迁移 PR，审阅并合并后生效。

## v2.1.1

<!-- private-deployment-files: false -->

### English

- Edit environment variables from each service’s container settings. When SSH credentials are required, the setup link opens the host’s credential settings.
- During initialization and SSH credential migration, the dialog stays open until GitHub Actions confirms the submitted run. Host settings show job and step progress, the next action after verification, and a link to the latest run. If migration fails because the host lacks age, the console shows how to install it and retry.
- The initialization form explains how to generate and authorize a temporary administrator SSH key, when the workflow revokes it, and how to clean up after an interrupted attempt.

### 中文

- 环境变量统一在各服务的「容器设置」中修改。需要配置 SSH 凭据时，可从这里直接跳转到对应主机的凭据设置。
- 初始化和迁移 SSH 凭据时，弹窗会等待 GitHub Actions 确认收到任务。主机设置显示任务和步骤进度，验证成功后提示下一步，并保留最近运行的链接。如果迁移因主机缺少 age 而失败，控制台会显示安装方法和重试入口。
- 初始化表单说明如何生成和授权一次性管理员 SSH 密钥、工作流何时自动撤销授权，以及初始化中断后如何清理。

## v2.1.0

<!-- private-deployment-files: false -->

### English

- Add services in a dialog, select one or both of the `edge` and `backend` networks, and preview the CUE changes before opening a pull request.
- Container settings show each declared environment variable and its source. When editing a shared host variable, you can see which services reference it. New values are visible while typing, cleared on submission and encrypted in the browser for the host. After the write succeeds, redeploy from the same screen to apply the values.
- The console update dialog tracks Cloudflare Workers Builds for the submitted commit. Refreshing the page restores progress and prevents duplicate submissions. Once the new Worker responds, the dialog offers to reload. To see build status, grant the GitHub App **Checks** read access on the console source repository.
- The Chinese interface and guides now use **Homelab 控制台**. Sign in to access updates. The setup guide covers installation and routine updates, and the operations guide covers permissions, alternative deployments and migrations. Projects already using the v2.0.0 Starter can upgrade the console directly.

### 中文

- 添加服务时可在弹窗中单选 `edge`、`backend` 或同时选择两个网络，预览 CUE 差异后再创建配置 PR。
- 容器设置会列出已声明的环境变量及其来源，修改共享主机变量时可查看引用它的服务。新值在输入时可见，提交后输入框清空，浏览器用主机公钥加密发送。写入成功后，可在同一页面重新部署主机以应用新值。
- 控制台更新弹窗会跟踪此次提交的 Cloudflare Workers Builds 进度。刷新页面后可继续查看进度，避免重复提交。新版 Worker 开始响应后，弹窗会提示刷新。要查看构建状态，请为 GitHub App 授予控制台源码仓库的 **Checks** 读权限。
- 中文界面和指南统一使用 **Homelab 控制台**，登录后可查看更新。安装指南涵盖初次安装和日常更新，运维指南涵盖权限排查、其他部署方式和迁移。已使用 v2.0.0 Starter 的项目可直接升级控制台。

## v2.0.0

<!-- private-deployment-files: true -->

### English

- **Breaking:** Private projects now keep host settings in `config/<host>.cue` and shared CUE rules at the repository root. v2.0.0 can open both layouts. Older consoles can only open the original layout, so upgrade the console before merging a private migration PR.
- The dashboard reads `.homelab-starter-version` when you open a project. A missing or outdated record prompts you to create a migration PR or review an existing one. Projects on the expected deployment version show no notice, including after a console-only release.
- To migrate from v1.1.2, confirm the console update, wait for Cloudflare to finish and reopen your project. Create a migration PR when prompted, or open the existing PR. Verify that your hosts and services load and the PR checks pass before merging. To review the PR ahead of the upgrade, run `pnpm starter:migrate OWNER/PRIVATE-REPOSITORY v2.0.0` from the v2.0.0 console checkout.
- The update dialog flags releases that change private deployment files and lets you create a PR in the bound repository when confirming the upgrade. Rechecking shows progress. The dashboard displays the branch and commit to the right of the running version.
- The README, setup guide and contributor guide are available in English and Simplified Chinese. CI now validates deployment workflows in the directory layout that private projects actually receive. The console’s JavaScript dependencies and CI actions, and the Starter’s Go dependencies, have also been updated.

### 中文

- **破坏性变更：** 私库的主机配置保存在 `config/<主机>.cue`，共用的 CUE 规则移到仓库根目录。v2.0.0 可以打开新旧两种布局。旧版控制台只能打开原布局，请先升级控制台，再合并私库迁移 PR。
- 打开项目时，控制台会读取 `.homelab-starter-version`。缺少版本记录或部署版本落后时，可以创建迁移 PR 或查看已有 PR。部署版本匹配时，控制台保持原样。仅更新控制台的发布沿用原部署版本。
- 从 v1.1.2 升级时，先在控制台确认更新，等 Cloudflare 部署完成后重新打开原项目。根据提示点击「创建迁移 PR」或「查看迁移 PR」。确认主机和服务可以正常查看、PR 检查通过后再合并。如需提前审阅，可在 v2.0.0 控制台源码目录运行 `pnpm starter:migrate OWNER/PRIVATE-REPOSITORY v2.0.0`。
- 更新弹窗会标明哪些发布涉及私库部署文件，确认升级时可以一并在绑定的私库创建 PR。重新检查时会显示加载状态。控制台将分支和提交标识放回当前版本号右侧。
- README、部署指南和贡献者指南均提供英文和简体中文。CI 会按私库实际接收的目录结构校验部署工作流。本次还更新了控制台的 JavaScript 依赖、CI 使用的 Actions 和私库模板的 Go 依赖。

## v1.1.2

<!-- private-deployment-files: false -->

### English

- The project selector hides the version and places sign-out on the left of the bind or create action.
- The dashboard shows the running version in the upper-right corner. A blue dot appears to its left when a stable update is available. Select the version to review the release.

### 中文

- 项目选择页隐藏版本号，左侧退出登录，右侧绑定仓库或创建项目。
- 工作台右上角显示当前运行版本。有正式版更新时，版本号左侧会出现蓝点，点击版本号即可查看更新说明。

## v1.1.1

<!-- private-deployment-files: false -->

### English

- Maintainers can review and confirm updates in their own console. Publishing a stable tag makes the release available to installations. The upstream installation tracks a dedicated production branch, which advances on confirmation.

### 中文

- 维护者也可以在自己的控制台查看并确认升级。发布稳定版标签后，各实例即可发现更新。官方实例使用独立的生产分支，确认升级后才推进到对应版本。

## v1.1.0

<!-- private-deployment-files: false -->

### English

- Open the console to check for stable updates. Review all intervening releases and confirm to update the GitHub branch connected to Cloudflare Workers Builds. This works for standalone installations and release-tracking forks without enabling GitHub Actions.
- The README opens the one-click Cloudflare installer. Contributors can still deploy their forks. Breaking changes and major upgrades prompt operators to review migration instructions.

### 中文

- 打开控制台即可检查正式版更新。可以查看跨过的所有版本说明，确认后更新 Cloudflare Workers Builds 连接的 GitHub 分支。一键安装的独立仓库和跟踪正式版的 fork 都可以使用，无需启用 GitHub Actions。
- README 提供 Cloudflare 一键部署入口，贡献者也可以部署自己的 fork。遇到破坏性变更或跨主版本升级时，控制台会提示先阅读迁移说明。

## v1.0.1

<!-- private-deployment-files: true -->

### English

- GitHub installations can follow stable releases automatically. A daily workflow applies upstream changes to the connected console repository, where Cloudflare builds the update. Open the project selector for the installed version and upgrade instructions.
- Running `pnpm version patch`, `minor` or `major` opens a bilingual changelog draft in your Git editor. The saved notes and package version are included in the same tagged commit.
- The installation button follows the latest stable tag. The console and starter include MIT license information, and the project accepts private vulnerability reports.

### 中文

- 通过 GitHub 安装的控制台支持自动跟随正式版。工作流每天检查上游更新，把变更提交到连接 Cloudflare 的控制台仓库，再由 Cloudflare 构建发布。项目选择页可查看当前版本和升级说明。
- 运行 `pnpm version patch`、`minor` 或 `major` 时，Git 编辑器会打开双语更新日志草稿。保存后，更新说明和版本号会一起提交并打上标签。
- 一键部署按钮跟随最新正式版标签。控制台和 Starter 均附有 MIT 许可证，项目现已支持私密漏洞报告。

## v1.0.0

<!-- private-deployment-files: true -->

### English

- Deploy Homelab Console to your own Cloudflare account from the README and sign in with a GitHub App.
- Create a private homelab with an empty server inventory, or connect an existing repository to manage its servers.
- Edit CUE configuration, review proposed changes in pull requests, and check deployment results and logs from the console. Configuration and deployment records stay in the selected private repository.
- Publish the console by pushing a version tag. Ordinary pushes to `main` run the checks.

### 中文

- 通过 README 中的部署按钮将 Homelab Console 部署到自己的 Cloudflare 账户，并使用 GitHub App 登录。
- 创建一个主机清单为空的私有 homelab 项目，或绑定已有仓库来管理其中的服务器。
- 在控制台编辑 CUE 配置、审阅拉取请求中的变更，并查看部署结果和日志。配置和部署记录保存在选定的私有仓库中。
- 推送版本标签即可发布控制台。向 `main` 推送普通提交时，只运行检查。
