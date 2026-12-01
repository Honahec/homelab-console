# Homelab Console

**English** | [中文](README.zh.md)

Manage your virtual private servers (VPS), home servers and the services they run
from one console.
Define each server’s services in CUE and deploy them together with Docker Compose.
The console runs on Cloudflare Workers, and GitHub Actions deploys over SSH,
so your servers need no always-on management agent.

Sign in with GitHub to create or connect a private repository. Review
configuration changes in pull requests and keep your server inventory,
environment secrets and deployment history in the same project.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Honahec/homelab-console/tree/latest)

[Setup guide](docs/setup.md) · [Updating an installation](docs/setup.md#update-an-installed-console) · [Changelog](CHANGELOG.md) · [Releases](https://github.com/Honahec/homelab-console/releases)

## Contributing

Open an [issue](https://github.com/Honahec/homelab-console/issues) or send a pull
request from a topic branch in your fork to `Honahec/homelab-console:main`.
Use example domains and placeholder credentials when sharing configuration. [Developer guide](docs/development.md)

[MIT license](LICENSE) · [Report a security vulnerability](SECURITY.md)
