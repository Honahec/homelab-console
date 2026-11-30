# Homelab Console

A self-hosted deployment console for CUE-managed homelabs. Sign in with GitHub
to create a private project or connect an existing one. Configuration PRs,
server inventory, environment secrets, workflow runs and deployment logs live
in the selected private repository.

The React editor and Cloudflare Worker live here alongside the starter files
for new projects. The starter has an empty inventory. Changes to it affect
newly initialized repositories.

## Contributing

Public issues and pull requests are welcome for the console and starter.
Use synthetic hostnames and configuration in examples. To run the editor
locally, install the Go version in `cue/go.mod`, CUE v0.17.0, Node 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Run `pnpm lint`, `pnpm build` and
`node --experimental-strip-types --test test/projects.test.mjs` before opening
a PR. The build and project-routing tests run without GitHub or Cloudflare credentials.

[GitHub App setup, project onboarding and deployment](docs/setup.md)
