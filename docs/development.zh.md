# 开发和发布 Homelab 控制台

[English](development.md) | **中文**

## 在本地运行控制台

安装 Node.js 24 和 `package.json` 指定版本的 pnpm。编辑器使用的 Go 版本见 `cue/go.mod`。构建需要 CUE v0.17.0，构建脚本会在需要时安装它。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

要在本地测试登录，请注册一个开发用的 GitHub App。将 Vite 输出的本地访问地址加上 `/api/auth/callback` 作为回调地址。将 `.dev.vars.example` 复制为 `.dev.vars`，填入该 App 的凭据和随机生成的会话密钥。

提交 PR 前，运行与 CI 相同的检查。最后一条命令需要能从 `PATH` 找到 CUE v0.17.0。

```sh
pnpm lint
pnpm build
node --experimental-strip-types --test test/*.test.mjs
go -C cue test ./...
go -C cli test ./...
go -C starter test ./...
(cd starter && cue vet ./config)
```

## 发布版本

版本脚本会比较本次与上一版的私库部署文件，自动在更新日志中填写 `<!-- private-deployment-files: true -->` 或 `false`。维护者在双语摘要中说明实际影响。发布工作流会对照 Git 再次核对该字段。

1. 确认当前位于 `main` 分支且工作区干净，然后根据变更运行 `pnpm version patch`、`pnpm version minor` 或 `pnpm version major`。版本脚本会用 Git 编辑器打开更新日志草稿。先写英文摘要，再写中文翻译并保存。pnpm 会将更新日志和版本号一起提交，并给该提交打标签。如果编辑器报错或任一语言的摘要为空，本次版本更新会取消。无人值守发布时，可以提前提交写好的更新日志条目，或将 `GIT_EDITOR` 设为能填写草稿文件的命令。
2. 核对标签指向的提交，然后运行 `git push --atomic origin main --follow-tags`。
3. 在 GitHub Actions 中打开该标签触发的运行记录。工作流会核对版本、检查构建、将对应的更新日志写入运行摘要和 GitHub Release，并通过 GoReleaser（`.goreleaser.yaml`）构建并上传多平台 CLI 压缩包、`SHA256SUMS.txt` 与 shell 补全。配置以下可选仓库 Actions Secrets 后，发版会自动同步包管理器：
   - `HOMEBREW_TAP_TOKEN`：对 `Honahec/homebrew-tap` 拥有 **Contents: Read and write** 权限的 Fine-grained PAT（自动更新 `Casks/homelab.rb`）。
   - `AUR_KEY`：已在 `aur.archlinux.org` 绑定的无密码 Ed25519 SSH 私钥（自动更新 `homelab-bin`）。
   未配置对应 Secret 时会自动跳过该渠道上传，不影响 GitHub Release 发布。随后发布任务会将供安装使用的 `latest` 分支推进到最新稳定版标签对应的提交。每个版本保留各自的标签。

要从本地部署最新发布版，请先获取远端标签，检出版本发布页显示的最新稳定版标签，再运行 `pnpm install --frozen-lockfile` 安装依赖。通过 Wrangler 登录后，运行 `pnpm run deploy`。[版本发布](https://github.com/Honahec/homelab-console/releases/latest)

## 记录破坏性变更

如果变更与现有配置、登录方式、部署流程或运维界面不兼容，请递增主版本号。在更新日志中，每条涉及破坏性变更的英文条目都以 `**Breaking:**` 开头，中文翻译以 `**破坏性变更：**` 开头。写明哪些用户受影响、需要怎么做，以及应在部署前还是部署后完成。如果迁移步骤较多，请附上迁移指南链接。

    - **Breaking:** Rename OLD_KEY to NEW_KEY in Worker secrets before upgrading.
    - **破坏性变更：** 升级前，将 Worker 密钥 OLD_KEY 重命名为 NEW_KEY。

对应的 Conventional Commit 应使用 `!` 标记，或在提交说明末尾添加 `BREAKING CHANGE:`。跨版本升级时，控制台的更新弹窗会显示当前版本与目标版本之间的所有更新条目。
