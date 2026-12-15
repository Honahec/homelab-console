# 安装和使用 Homelab 控制台

[English](setup.md) | **中文**

Homelab 控制台默认使用英文。在语言选择器中选择 **中文** 即可切换为简体中文。浏览器会记住你的选择。

## 必选配置

完成以下两步即可登录并绑定私有 homelab 仓库。

### 配置 GitHub 登录

创建 GitHub App，启用用户访问令牌过期机制，回调地址填写 `https://<控制台域名>/api/auth/callback`。记下 App 的 Client ID，并生成一个 Client Secret，稍后在 Cloudflare 安装时使用。[GitHub Apps 设置](https://github.com/settings/apps)

在 **Permissions & events → Repository permissions** 中，按所用功能授予下表中的权限，写操作需要 **Read and write**。这些权限适用于该 App 安装时选中的仓库。

| 功能 | 仓库权限 |
| --- | --- |
| 确认控制台升级 | 控制台源码仓库需要 **Contents** 写权限。查看 Cloudflare 构建进度还需要 **Checks** 读权限。如果推进部署分支会改变工作流文件，还需要 **Workflows**。 |
| 编辑私库配置、创建迁移 PR | **Contents** 和 **Pull requests**。更新 `.github/workflows/` 中的文件还需要 **Workflows**。 |
| 执行部署、管理主机 | **Actions** 用于触发工作流、查看运行记录和日志。**Environments** 用于管理私库 `production` 环境中的主机变量和密钥。 |
| 通过控制台创建新私库 | 另加 **Administration**。初始化会创建 `production` 环境，并在需要时将默认分支改名为 `main`。 |

打开 **Install App**，选择 **Only select repositories**，勾选 Cloudflare 构建连接的**控制台源码仓库**（你自己的安装副本或 fork）和要管理的**私有 homelab 仓库**。尚未创建的仓库可以在创建后补选。如果仓库分属不同账号或组织，请允许其他账号安装此 App，并在各自账号下安装。登录用户也需要拥有执行相应操作的权限。[已安装的 GitHub Apps](https://github.com/settings/installations)

### 部署并连接项目

1. 点击 README 的 **Deploy to Cloudflare**，选择 GitHub，使用安装程序识别的构建命令。填写 Worker 密钥 `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` 和 `SESSION_SECRET`。最后一项可用 `openssl rand -hex 32` 生成。[从 README 开始部署](../README.zh.md)
2. 将 GitHub App 回调地址的域名改为实际 Worker 域名，在 App 安装设置中补选新建的控制台源码仓库，然后打开控制台并选择「使用 GitHub 登录」。
3. 选择「绑定已有项目」，填写默认分支为 `main` 的私库 `owner/repository`。也可以选择「新建私有项目」，在个人账号下创建私库。新建项目需要 GitHub 套餐支持私库部署环境。如果初始化因仓库授权暂停，在 App 安装设置中补选新仓库，再点击「继续初始化 _owner/repository_」。

## 可选配置

按需启用以下扩展能力。Docker Hub 查询、私有 GHCR 查询和操作日志均运行在 Cloudflare Workers 或 GitHub Actions 上，不占用目标主机资源；Cloudflare Tunnel 直连会在目标主机常驻两个轻量服务。

### 使用 Docker Hub 账号查询镜像

要用 Docker Hub 账号查询 `:latest` 镜像，请创建权限为 **Repo Public Read-only** 的个人访问令牌。在控制台 Worker 的 **Settings → Variables and Secrets** 中，将 Docker ID 填入 `DOCKERHUB_USERNAME`，将令牌填入 `DOCKERHUB_TOKEN`，两项都选择 **Secret** 类型。[创建 Docker Hub 令牌](https://docs.docker.com/security/access-tokens/personal-access-tokens/)

未配置 `DOCKERHUB_TOKEN` 时，Worker 会匿名查询公开镜像。Docker Hub 的 IP 请求频率限制也适用于已认证的请求。[Docker Hub 限流规则](https://docs.docker.com/docker-hub/usage/)

### 查询私有 GHCR 镜像

填写以 `:latest` 结尾的 GHCR 镜像地址，控制台会将其锁定到当前摘要。要让 Worker 直接查询私有镜像，请创建具有 `read:packages` 权限且能读取镜像包的 GitHub 经典个人访问令牌。在 Worker 的 **Settings → Variables and Secrets** 中，将令牌设为 `GHCR_TOKEN` 密钥，将令牌所属的 GitHub 用户名设为 `GHCR_USERNAME`。Worker 仅在登录账号匹配该用户名时使用令牌。[GitHub Container registry 认证](https://docs.github.com/zh/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry)

Worker 无法访问镜像时，控制台可在绑定的私库中运行查询。已有项目可合并部署文件更新以安装查询工作流。工作流沿用部署使用的 Actions 密钥 `GHCR_TOKEN` 和可选变量 `GHCR_USERNAME`。也可以在镜像包的 **Manage Actions access** 中授权项目，让工作流使用自己的 `GITHUB_TOKEN`。

Actions 查询在 `production` 环境运行，遵循该环境的审批和等待时间设置。若该环境使用自定义部署保护规则，可配置有权读取镜像的 Worker 令牌，或直接填写镜像摘要。[GitHub 环境保护规则](https://docs.github.com/zh/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments#interaction-with-protection-rules)

### 通过 Cloudflare Tunnel 读取主机环境变量

按主机配置后，控制台可用一次 Worker 请求取得当前值。先合并 Starter 更新并部署主机。

**预计主机资源占用**：常驻内存约 30–45 MB（`homelab-env-reader` 约 5 MB，`cloudflared` 约 25–40 MB），二进制磁盘占用约 50 MB，空闲 CPU 占用可忽略。

#### 在控制台自动配置

1. 打开「服务器」，选择已启用的托管主机，点击「配置 Cloudflare Tunnel 直连」。
2. 确认操作清单后，填写 Cloudflare 账号 ID 和一次性 API 令牌（所需账号权限：**Cloudflare Tunnel: Edit**、**Connectivity Directory: Edit**、**Workers Scripts: Edit**）。控制台仅在本次请求中使用该令牌，不会保存。
3. 点击「授权并配置」。控制台会自动创建或复用 Tunnel 与指向 `127.0.0.1:9786` 的 HTTP VPC Service，为控制台 Worker 添加 VPC 绑定与读取密钥，使用主机 `age` 公钥加密下发令牌，并通过 GitHub Actions 在主机安装并启动 `homelab-env-reader` 与 `homelab-cloudflared` 服务。

#### 手动配置

如需自行管理 `cloudflared` 和 Worker 绑定，请在运行读取服务的同一台主机上运行 `cloudflared`。[Workers VPC 安装指南](https://developers.cloudflare.com/workers-vpc/get-started/)

1. 从主机已上传的版本安装新版 CLI。运行 `openssl rand -hex 32` 生成令牌，保存到权限为 `0600` 的 `/srv/homelab/env/.reader-token`，文件所有者设为能读取主机环境文件的账号。

   ```sh
   candidate=$(readlink -f /srv/homelab/candidate)
   sudo install -m 0755 "$(dirname "$candidate")/homelab" /usr/local/bin/homelab-env-reader
   ```

2. 使用该账号启动读取服务，将 `demo` 替换为主机 ID。可以交由系统服务管理器持续运行。服务监听 `127.0.0.1:9786`。

   ```sh
   /usr/local/bin/homelab-env-reader serve-env --host demo --token-file /srv/homelab/env/.reader-token
   ```

3. 通过该主机的 Tunnel 创建 HTTP VPC Service，将目标设为 `127.0.0.1` 的 `9786` 端口。在控制台 Worker 中，将绑定命名为 `HOMELAB_ENV_<仓库 ID>_<主机 ID>`，主机 ID 转大写并把连字符换为下划线。例如，仓库 `123456789` 的主机 `demo` 使用 `HOMELAB_ENV_123456789_DEMO`，读取令牌存为 Worker 密钥 `HOMELAB_ENV_TOKEN_123456789_DEMO`。可运行 `gh api repos/OWNER/REPOSITORY --jq .id` 查看仓库数字 ID。[添加 VPC 绑定](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/#workers-binding-configuration)

控制台校验仓库写权限，并在请求的 `main` 版本已上传到主机时直接读取。主机加密结果并传给浏览器。`production` 有保护规则或直连不可用时，控制台通过 Actions 读取。

### 配置操作日志与请求追踪

在控制台 Worker 的 **Settings → Variables and Secrets** 中添加两个密钥。将 Cloudflare 账号 ID 填入 `OBSERVABILITY_ACCOUNT_ID`。创建仅限该账号、具有 **Workers Observability Write** 权限的 API 令牌，填入 `OBSERVABILITY_API_TOKEN`。Cloudflare 的日志查询接口要求此权限。控制台在服务端按已验证的项目筛选记录。[Cloudflare 查询权限](https://developers.cloudflare.com/api/resources/workers/subresources/observability/subresources/telemetry/methods/query/)

## 更新已安装的控制台

从使用 Durable Objects 的版本升级前，请先配置上述密钥并保存需要长期保留的旧操作记录。部署新版 Worker 时，Wrangler 会自动永久删除旧的 `OperationLog` 命名空间和 SQLite 数据。升级后的页面可查询 Cloudflare Observability 保留期内的记录。

点击控制台中的版本号，阅读发布说明并确认更新。弹窗会跟踪此次提交的 Cloudflare 构建进度，刷新页面后仍可查看。新版 Worker 开始响应后，点击「刷新并使用新版」。如果发布涉及私库部署文件，可以在更新时一并创建 PR。也可以先升级控制台，再打开项目，根据提示点击「创建迁移 PR」或「查看迁移 PR」。审阅变更并等检查通过后再合并。

从 fork 部署、排查权限错误或迁移旧版安装，请参阅[运维指南](operations.zh.md)。
