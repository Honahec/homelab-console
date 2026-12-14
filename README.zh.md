# Homelab 控制台

[English](README.md) | **中文**

在一个控制台里统一管理你的 VPS（虚拟专用服务器）、家用服务器和上面的容器化服务。用 CUE 声明每台服务器要运行的服务，再用 Docker Compose 一起部署。控制台运行在 Cloudflare Workers 上，服务器无需额外运行常驻管理进程。

**服务器无法直连 Docker Hub 等镜像仓库，也能部署容器服务。** GitHub Actions 会拉取服务器缺少的镜像，通过 SSH 传到服务器，再由 Docker Compose 使用本地镜像启动服务。

使用 GitHub 登录后，可以创建或绑定私有仓库。你可以通过 PR 审查配置变更，在同一个项目中管理服务器清单和环境密钥，查看部署记录和日志。

[![部署到 Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Honahec/homelab-console/tree/latest)

[安装指南](docs/setup.zh.md) · [CLI 指南](docs/cli.zh.md) · [更新已安装的控制台](docs/setup.zh.md#更新已安装的控制台) · [更新日志](CHANGELOG.md) · [版本发布](https://github.com/Honahec/homelab-console/releases)

## 参与贡献

欢迎在 GitHub 上提交 issue，也可以在自己的 fork 中创建分支，向 `Honahec/homelab-console:main` 发起 PR。分享配置时，域名请使用示例域名，凭据请用占位符代替。[提交 issue](https://github.com/Honahec/homelab-console/issues) · [开发指南](docs/development.zh.md)

[MIT 许可证](LICENSE) · [报告安全漏洞](SECURITY.md)
