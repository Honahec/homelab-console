# Homelab 控制台部署与运维

[English](operations.md) | **中文**

首次配置和日常升级请参阅[安装指南](setup.zh.md)。

## 排查 GitHub 授权

看到「GitHub 未授予执行此操作的权限。」时，请检查这次操作的目标仓库。升级控制台写入 Cloudflare 连接的源码仓库，创建迁移 PR 则写入绑定的私库。

1. 在 GitHub App 注册页打开 **Permissions & events → Repository permissions**，按安装指南中的表格检查权限。迁移 PR 涉及工作流文件时，确认 **Contents**、**Pull requests** 和 **Workflows** 均为 **Read and write**。[GitHub Apps 设置](https://github.com/settings/apps)
2. 在目标仓库所属账号或组织的 **Installed GitHub Apps → Configure** 中检查仓库选择。已有安装新增权限后，需要安装所有者批准请求，才能使用新权限。[已安装的 GitHub Apps](https://github.com/settings/installations) · [GitHub 权限说明](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)
3. 确认登录用户对目标仓库有相应权限，再重试。通过控制台创建个人仓库时，**Repository creation** 写权限可用于创建仓库，但初始化还会创建环境，需要 **Administration** 写权限。[创建仓库](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user) · [创建环境](https://docs.github.com/en/rest/deployments/environments#create-or-update-an-environment)

## 其他部署方式

如果从自己的 GitHub fork 部署，创建 fork 时取消勾选 **Copy the main branch only**。在 Cloudflare 的 **Workers & Pages** 中连接已有仓库，将生产分支设为 `latest`，构建命令设为 `pnpm run build`，部署命令设为 `pnpm run deploy`，并配置相同的三个 Worker 密钥。如果 fork 中只有 `main`，可以从上游稳定版标签创建 `latest` 分支。

控制台会在构建时识别源码仓库和 Workers Builds 使用的分支。如果无法识别，请将 Worker 变量 `CONSOLE_REPOSITORY`（格式为 `owner/repository`）和 `CONSOLE_BRANCH` 分别设为 Cloudflare **Settings → Builds** 中连接的 GitHub 仓库和分支。如果通过源码管理 Worker 变量，请将这两项写入 Wrangler 配置。如果识别到的 Worker 名称与 GitHub 检查记录不一致，请将 Worker 变量 `CONSOLE_WORKER_NAME` 设为检查名称中 `Workers Builds: ` 后的名称。

确认更新后，控制台会更新连接到 Cloudflare 的分支。跟随 `latest` 的 fork 会快进到发布标签指向的提交。对于独立副本，控制台会将版本之间的文件变更作为一次提交应用到部署分支，并保留该仓库自己的工作流。如果上游变更与你的修改冲突，或分支保护规则限制了推送，请在 GitHub 中处理。随后可以在 Cloudflare 查看构建进度，完成后刷新控制台，核对运行版本。如果构建失败，可以在 Workers Builds 中查看原因并重试。

如果直接从上游仓库部署，请从稳定版标签创建专用的 `production` 分支，并将 Workers Builds 连接到该分支。维护者也在控制台内确认更新，每次确认都会将 `production` 快进到选定的标签。发布新版时，`latest` 会指向新的稳定版，供新用户安装。

如果使用 GitLab，或部署未连接 GitHub 源码仓库，请使用自己的部署工具部署已发布的标签。如果你曾在自己的副本中启用 v1.0.1 的定时更新工作流，请删除 `.github/workflows/update-console.yml`，以便只在确认后更新。

## 私库布局与迁移

主机、服务、端口和站点配置写在 `config/<主机>.cue`。仓库根目录的 CUE 校验与输出规则、CLI、工作流和部署脚本由 Starter 维护。`config/00-package.cue` 为尚未添加主机的仓库声明 CUE 包。README、许可证和忽略规则只在初始化时写入。Starter PR 会在 `.homelab-starter-version` 中记录版本。旧项目可以在合并迁移 PR 前继续使用原布局。对于手动修改过的模板文件，控制台会保留与上游改动互不重叠的部分。遇到冲突时，可以先在私库 PR 中对照发布版处理提示的文件再重试，也可以取消勾选，仅更新控制台。

### 在旧版控制台运行时准备迁移

旧版控制台可以继续使用现有私库布局，同时提前审阅目标版本的迁移。准备 Node 24、pnpm 和 GitHub CLI，克隆控制台仓库，在仓库根目录运行以下命令。将 `vX.Y.Z` 替换为准备部署的已发布稳定版标签。

```sh
gh auth login
pnpm install --frozen-lockfile
pnpm starter:migrate OWNER/PRIVATE-REPOSITORY vX.Y.Z
```

命令会在指定私库中创建或复用迁移 PR。先审阅变更并等待检查通过，保持 PR 打开，然后升级控制台。确认新版控制台能打开现有项目后，再合并私库 PR。如果控制台部署失败，保留 PR 并重试部署。如果 GitHub CLI 令牌缺少工作流写权限，可运行 `gh auth refresh -h github.com -s workflow`。

## 私库与主机运维

迁移旧主机的仓库级凭据时，另将 **Variables** 和 **Secrets** 设为 **Read and write**，用于读取旧变量并清理已迁移的仓库级变量和密钥。

- **绑定已有项目**。输入 GitHub 仓库的 `owner/repository`。控制台会检查仓库是否私有、默认分支是否为 `main`，并检查 CUE 模块、配置 schema、输出定义，以及 validate、deploy 和 host-lifecycle 三个工作流。项目的主机元数据和工作流输入应与 Starter 兼容。绑定过程只读取仓库。
- 在侧栏选择「切换项目」。当前选择会存入与登录用户绑定的加密 HttpOnly Cookie，有效期为 30 天。每次操作仓库时，控制台都会根据用户当前的 GitHub 授权核对仓库 ID，并检查仓库是否仍为私有。

在编辑器中添加第一台主机，然后在私有项目中合并登记该主机的清单 PR。使用已核实的 SSH 主机指纹和一次性管理员 SSH 密钥初始化主机。准备就绪后，合并该主机的服务配置。只修改 `config/<主机>.cue` 时，部署工作流只发布本次涉及且处于 active 状态的主机。修改共享部署文件时，会发布所有活跃主机。应用的实际环境变量值保存在服务器的 `/srv/homelab/env/` 下。

可在「主机设置」（或 `config/<主机>.cue` 中的 `metadata.imageDelivery`）中按主机选择镜像传输方式。默认（`ssh`）由 GitHub Actions 运行器拉取镜像并经 SSH 导入服务器。选择「在服务器直接拉取」（`direct`）后，服务器会直接从镜像仓库拉取缺失镜像，不经 SSH 传输镜像包。直接拉取模式下还可配置 `metadata.imageProxy`（例如 `hub.example.com`），让服务器统一从 `<代理>/<上游镜像>` 拉取（包含 Docker Hub 和 `ghcr.io`），同时在 CUE 配置中保留原始上游镜像地址。Actions 仅针对缺失镜像实际访问的仓库，通过 SSH 标准输入传入临时凭据：`ghcr.io` 使用 `GHCR_TOKEN`（或 `GITHUB_TOKEN`）与 `GHCR_USERNAME`，Docker Hub 可选使用 `DOCKERHUB_USERNAME` 与 `DOCKERHUB_TOKEN`，镜像代理或其他私有仓库可选使用 `REGISTRY_CREDENTIALS` 密钥（JSON 数组 `[{"registry","username","password"}]`）。若未在 `REGISTRY_CREDENTIALS` 中提供代理凭据，服务器会沿用本机已登录的 Docker 配置。临时凭据仅在拉取期间写入临时 Docker 配置目录，拉取结束后立即删除。已有项目需先合并 Starter 部署文件更新，再启用服务器直接拉取或镜像代理。

同一主机的服务、网络、挂载、站点和主机配置可以分次暂存。在「审阅主机草稿」中查看累计差异并创建一个 PR。在同一浏览器标签页刷新可以恢复已暂存的草稿。如果该主机已有待处理的控制台 PR，请先审阅并合并或关闭它，再提交下一次修改。

打开服务的「CUE」标签页可编辑该服务的声明。编辑器会高亮语法、根据项目的 CUE 规则补全字段和可选值，并在对应行标记错误。点击「补全建议」或按 Ctrl+Space 可打开候选列表。「格式化并暂存」会把修改加入主机草稿。服务由多个声明组合而成时，请使用主机的「CUE」标签页。

在「变更审阅」勾选要入队的 PR，也可以打开某一项变更单独入队。任务等待所选提交的检查和必要审阅通过，验证它们与当前 `main` 合并后的配置，再一次更新 `main`。如果出现冲突、校验失败，或校验期间 `main` 发生变化，任务会在发布前停止。关闭控制台后，仍可在「部署记录」查看进度。

仓库的 Actions 令牌通过快进推送发布已校验的版本。分支规则可能阻止该推送。使用旧版 Starter 且没有入队功能的项目，可以在 GitHub 上完成审阅与合并，也可以通过控制台创建并审阅 Starter 迁移 PR。

「部署记录」会显示主机是否已通过验证、正在等待环境变量，或只完成了部分部署。「目标版本」是本次尝试发布的版本，「最近验证版本」是该主机最近一次通过验证的版本。部署和写入环境变量按主机依次运行。如果要让部署使用新值，请在写入完成后再提交部署。

添加服务时，点「添加环境变量」填写变量名和初始值。已有服务可以在「环境变量」页使用同一操作。此功能需要更新私有项目的 Starter，并登记主机加密公钥。浏览器在暂存前用主机公钥加密初始值，密文随私库配置 PR 一起审阅。部署时主机会在启动容器前解密并补齐缺失的键，已有键会保留当前值。

在「服务 → 环境变量」中点击「读取主机值」，即可明文查看当前值。已有项目需合并 Starter 迁移 PR，并等待主机部署更新后的版本。主机从环境文件中读取已声明的键，并加密结果传回当前浏览器标签页。配置了可用的 VPC Service 时，控制台会直连主机。其他情况下，控制台会启动 Actions 任务。点击「刷新主机值」可重新读取。[Cloudflare Tunnel 配置](setup.zh.md#通过-cloudflare-tunnel-读取主机环境变量)

点击变量旁的「编辑」可写入新值。弹窗会预填上次读取的值。如果一个容器变量引用了多个主机变量，请选择要更新的主机键。多个服务可能引用同一个主机键。浏览器会加密新值并发送给主机，写入任务会更新已有键或追加缺失的键。Compose 固定值通过私库配置 PR 修改。

写入任务成功后，点击「重新部署此主机」应用新值。可以先完成多项写入，再统一部署一次。在「部署记录」中查看运行结果。

## 查找操作或部署失败原因

在已绑定的项目中打开**操作日志**，选择**仅看失败**并展开**请求详情**，即可核对请求 ID。打开**请求追踪**可查看请求时间轴。点击任意一行可查看请求方法、目标地址、结果、开始时间和耗时。控制台查询 Cloudflare Observability 最近七天内仍保留的数据。追踪启用前的请求或尚未完成入库的请求可能只有日志。查询被拒绝时，请按[安装指南](setup.zh.md)检查账号 ID 和令牌权限。

登录失败、绑定失败、控制台更新以及项目身份校验前被拒绝的请求，可在该控制台的 Cloudflare Workers Logs 中按 `console.operation` 和请求 ID 查找。保留时间取决于 Cloudflare 套餐。操作记录包含操作信息、状态和诊断代码，请求正文、Cookie、令牌、配置内容和作业输出均不写入操作记录。

GitHub 权限提示列出权限名称和访问级别，加号表示需要同时具备，斜杠分隔可选组合。请核对目标仓库的 App 安装授权及当前用户的访问权。404 也可能表示资源已移动或对当前用户不可见。

在**部署记录**中打开对应运行，可查看失败的作业和步骤。控制台识别出原因时会给出排查建议，并显示匹配的报错原文。例如，SSH 连接被拒绝时应检查监听端口，公钥认证失败时应检查部署用户的授权公钥。展开步骤日志可查看错误和警告的上下文，也可以通过作业链接查看完整日志。新生成的操作记录会包含已识别的诊断代码。
