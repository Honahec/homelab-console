# Develop and release Homelab Console

## Run the console locally

Install Node 24 and the pnpm version in `package.json`. The editor uses the Go
version in `cue/go.mod`. The build uses CUE v0.17.0 and installs it when needed.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

To test sign-in locally, register a development GitHub App with a callback at
`/api/auth/callback` on the local origin printed by Vite. Copy
`.dev.vars.example` to `.dev.vars` and fill in that App's credentials and a
random session key.

Before opening a pull request, run the same checks as CI:

```sh
pnpm lint
pnpm build
node --experimental-strip-types --test test/projects.test.mjs
go -C starter test ./...
(cd starter && cue vet ./config)
```

The final check uses CUE v0.17.0 on your PATH.

## Publish a version

Configure the `CLOUDFLARE_API_TOKEN` Actions secret and
`CLOUDFLARE_ACCOUNT_ID` repository variable for the publishing repository.

1. On an up-to-date main branch, add a heading such as `## v1.0.1` at the top
   of the [changelog](../CHANGELOG.md). Summarize user-facing changes and upgrade steps
   under `### English`, then translate each item in order under `### 简体中文`.
   Commit both sections together.
2. Run `pnpm version patch` for a patch release, or use `minor` or `major` for
   the corresponding version bump. Push the commit and annotated tag together
   with `git push --atomic origin main --follow-tags`.
3. Open the Actions run for the tag. It checks the version and build, deploys
   the Worker when Cloudflare credentials are configured, and copies the
   changelog entry into the run summary and the GitHub Release. The release
   job advances the `latest` install branch to the commit identified by the
   latest published stable tag. Each version keeps its own tag.

For a local deployment of the latest published version, fetch the tags and
check out the tag shown in [Releases](https://github.com/Honahec/homelab-console/releases/latest).
Install dependencies with `pnpm install --frozen-lockfile`, sign in with
Wrangler, and run `pnpm run deploy`.
