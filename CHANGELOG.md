# Changelog

## Unreleased

### English

- **Breaking:** The private repository now keeps deployment rules separate from host configuration. Older consoles cannot open the migrated layout. Keep any migration Pull Request open while upgrading the console.
- Confirm the console update here. Once Cloudflare finishes deploying, refresh the console and open your existing project to verify that its hosts and services load.
- If you do not have a migration Pull Request yet, choose “同步私库部署文件” on the project selector. Review the private repository’s Pull Request and merge it once its checks pass.

### 中文

- **破坏性变更：** 私库将部署规则与主机配置分开存放。旧版中台无法打开迁移后的项目。如果已经创建迁移 Pull Request，请先保留，等新版中台验证通过后再合并。
- 在本窗口确认更新。等 Cloudflare 部署完成后刷新中台，打开原项目，确认主机和服务可以正常查看。
- 如果还没有迁移 Pull Request，回到项目选择页，点击「同步私库部署文件」。审阅私库中的 Pull Request，等检查通过后合并。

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

- 维护者也可以在自己的中台查看并确认升级。发布稳定版标签后，各实例即可发现更新。官方实例使用独立的生产分支，确认升级后才推进到对应版本。

## v1.1.0

<!-- private-deployment-files: false -->

### English

- Open the console to check for stable updates. Review all intervening releases and confirm to update the GitHub branch connected to Cloudflare Workers Builds. This works for standalone installations and release-tracking forks without enabling GitHub Actions.
- The README opens the one-click Cloudflare installer. Contributors can still deploy their forks. Breaking changes and major upgrades prompt operators to review migration instructions.

### 中文

- 打开中台即可检查正式版更新。可以查看跨过的所有版本说明，确认后更新 Cloudflare Workers Builds 连接的 GitHub 分支。一键安装的独立仓库和跟踪正式版的 fork 都可以使用，无需启用 GitHub Actions。
- README 提供 Cloudflare 一键部署入口，贡献者也可以部署自己的 fork。遇到破坏性变更或跨主版本升级时，中台会提示先阅读迁移说明。

## v1.0.1

<!-- private-deployment-files: true -->

### English

- GitHub installations can follow stable releases automatically. A daily workflow applies upstream changes to the connected console repository, where Cloudflare builds the update. Open the project selector for the installed version and upgrade instructions.
- Running `pnpm version patch`, `minor` or `major` opens a bilingual changelog draft in your Git editor. The saved notes and package version are included in the same tagged commit.
- The installation button follows the latest stable tag. The console and starter include MIT license information, and the project accepts private vulnerability reports.

### 中文

- 通过 GitHub 安装的中台支持自动跟随正式版。工作流每天检查上游更新，把变更提交到连接 Cloudflare 的中台仓库，再由 Cloudflare 构建发布。项目选择页可查看当前版本和升级说明。
- 运行 `pnpm version patch`、`minor` 或 `major` 时，Git 编辑器会打开双语更新日志草稿。保存后，更新说明和版本号会一起提交并打上标签。
- 一键部署按钮跟随最新正式版标签。中台和 Starter 均附有 MIT 许可证，项目现已支持私密漏洞报告。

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
- 在中台编辑 CUE 配置、审阅拉取请求中的变更，并查看部署结果和日志。配置和部署记录保存在选定的私有仓库中。
- 推送版本标签即可发布中台。向 `main` 推送普通提交时，只运行检查。
