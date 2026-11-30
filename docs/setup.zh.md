# 安装和使用中台

[English](setup.md) | **中文**

## 配置 GitHub 登录

创建 GitHub App，将回调地址设为 `https://<console-host>/api/auth/callback`，并启用用户访问令牌过期机制。将 App 安装到私有项目所属的账号，并授予它访问该仓库的权限。如果中台供多个 GitHub 账号使用，请允许这些账号安装 App。

在 GitHub App 的仓库权限中，将 **Contents**、**Pull requests**、**Actions** 和 **Environments** 设为可写。如果需要通过中台创建仓库，还要授予 **Administration**（或 **Repository creation**）写权限，以及用于写入三个 Actions 工作流的 **Workflows** 写权限。迁移旧主机凭据时，还需要仓库的 **Variables** 和 **Secrets** 写权限。操作必须同时满足登录用户的权限和 App 在该仓库获得的安装权限。[GitHub 创建仓库接口](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user)

## 部署到 Cloudflare

点击[中文首页](../README.zh.md)上的 **Deploy to Cloudflare**，选择 GitHub，安装程序会在你的账号下创建独立副本。填写三个 Worker 密钥，可以用 `openssl rand -hex 32` 生成其中的 `SESSION_SECRET`。使用安装程序识别的构建和部署命令，并确认 GitHub App 回调地址的域名与实际部署域名一致。

如果从自己的 GitHub fork 部署，创建 fork 时取消勾选 **Copy the main branch only**。在 Cloudflare 的 **Workers & Pages** 中连接已有仓库，将生产分支设为 `latest`，构建命令设为 `pnpm run build`，部署命令设为 `pnpm run deploy`，并配置相同的三个 Worker 密钥。如果 fork 中只有 `main`，可以从上游稳定版标签创建 `latest` 分支。

## 更新已安装的中台

每次打开中台都会检查稳定版更新。点击登录页或工作台的版本号，可以查看当前版本之后各个版本的更新说明。如果跨主版本升级，或说明中标记了破坏性变更，请先完成所列的迁移准备，再勾选确认并升级。

除了私有 homelab 仓库，GitHub App 还需要安装到**中台源码仓库**。更新时，请使用对中台仓库有推送权限的账号登录，并授予 App 对该仓库的 **Contents** 写权限。如果部署分支通过快进方式跟随发布标签，而本次发布修改了工作流，则可能还需要 **Workflows** 写权限。

中台会在构建时识别源码仓库和 Workers Builds 使用的分支。如果无法识别，请将 Worker 变量 `CONSOLE_REPOSITORY`（格式为 `owner/repository`）和 `CONSOLE_BRANCH` 分别设为 Cloudflare **Settings → Builds** 中连接的 GitHub 仓库和分支。如果通过源码管理 Worker 变量，请将这两项写入 Wrangler 配置。

确认更新后，中台会更新连接到 Cloudflare 的分支。跟随 `latest` 的 fork 会快进到发布标签指向的提交。对于独立副本，中台会将版本之间的文件变更作为一次提交应用到部署分支，并保留该仓库自己的工作流。如果上游变更与你的修改冲突，或分支保护规则限制了推送，请在 GitHub 中处理。随后可以在 Cloudflare 查看构建进度，完成后刷新中台，核对运行版本。如果构建失败，可以在 Workers Builds 中查看原因并重试。

如果直接从上游仓库部署，请从稳定版标签创建专用的 `production` 分支，并将 Workers Builds 连接到该分支。维护者也在中台内确认更新，每次确认都会将 `production` 快进到选定的标签。发布新版时，`latest` 会指向新的稳定版，供新用户安装。

如果使用 GitLab，或部署未连接 GitHub 源码仓库，请使用自己的部署工具部署已发布的标签。如果你曾在自己的副本中启用 v1.0.1 的定时更新工作流，请删除 `.github/workflows/update-console.yml`，以便只在确认后更新。

### 同步私库的 Starter

如果更新涉及私库部署文件，弹窗会提示这项变更，并提供在当前私库创建拉取请求的选项。等新版中台部署完成后，可以在 GitHub 审阅并合并。打开项目时，控制台读取私库 main 分支的 `.homelab-starter-version`。缺少版本文件或记录的部署版本较旧时，需要迁移。只改中台的发布沿用原部署版本。需要迁移时，点击「创建迁移 PR」或用「查看迁移 PR」打开已有的请求。部署文件已匹配时，提示自动消失。GitHub App 需要对私库拥有 **Contents** 和 **Pull requests** 写权限，修改工作流还需要 **Workflows** 写权限。

主机、服务、端口和站点配置写在 `config/<主机>.cue`。仓库根目录的 CUE 校验与输出规则、CLI、工作流和部署脚本由 Starter 维护。`config/00-package.cue` 为尚未添加主机的仓库声明 CUE 包。README、许可证和忽略规则只在初始化时写入。Starter PR 会在 `.homelab-starter-version` 中记录版本。旧项目可以在合并迁移 PR 前继续使用原布局。对于手动修改过的模板文件，中台会保留与上游改动互不重叠的部分。遇到冲突时，可以先在私库 PR 中对照发布版处理提示的文件再重试，也可以取消勾选，仅更新中台。

#### 在旧版中台运行时准备迁移

旧中台可以继续使用现有私库布局，同时提前审阅目标版本的迁移。准备 Node 24、pnpm 和 GitHub CLI，克隆中台仓库，在仓库根目录运行以下命令。将 `vX.Y.Z` 替换为准备部署的已发布稳定版标签。

```sh
gh auth login
pnpm install --frozen-lockfile
pnpm starter:migrate OWNER/PRIVATE-REPOSITORY vX.Y.Z
```

命令会在指定私库中创建或复用迁移 PR。先审阅变更并等待检查通过，保持 PR 打开，然后升级中台。确认新版中台能打开现有项目后，再合并私库 PR。如果中台部署失败，保留 PR 并重试部署。如果 GitHub CLI 令牌缺少工作流写权限，可运行 `gh auth refresh -h github.com -s workflow`。

## 连接项目

- **绑定已有项目**。输入 GitHub 仓库的 `owner/repository`。中台会检查仓库是否私有、默认分支是否为 `main`，并检查 CUE 模块、配置 schema、输出定义，以及 validate、deploy 和 host-lifecycle 三个工作流。项目的主机元数据和工作流输入应与 Starter 兼容。绑定过程只读取仓库。
- **新建私有项目**。输入仓库名称。中台会在你的个人 GitHub 账号下创建仓库，将 Starter 作为一次提交写入 `main`，并创建生产环境。你的 GitHub 套餐需要支持私有仓库的部署环境。如果 App 只能访问选定的仓库，请先在 App 安装设置中授权访问新仓库，再回到中台点击**继续初始化**。
- **切换项目**。在侧栏选择「切换项目」。当前选择会存入与登录用户绑定的加密 HttpOnly Cookie，有效期为 30 天。每次操作仓库时，中台都会根据用户当前的 GitHub 授权核对仓库 ID，并检查仓库是否仍为私有。

## 管理 homelab

在编辑器中添加第一台主机，然后在私有项目中合并登记该主机的清单 PR。使用已核实的 SSH 主机指纹和一次性管理员 SSH 密钥初始化主机。准备就绪后，合并该主机的服务配置。私有仓库的部署工作流会选取处于 active 状态的主机，并记录验证结果。应用的实际环境变量值保存在服务器的 `/srv/homelab/env/` 下。
