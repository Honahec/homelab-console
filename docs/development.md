# Develop and release Homelab Console

**English** | [中文](development.zh.md)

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
node --experimental-strip-types --test test/*.test.mjs
go -C cue test ./...
go -C cli test ./...
go -C starter test ./...
(cd starter && cue vet ./config)
```

The final check uses CUE v0.17.0 on your PATH.

## Publish a version

The version hook compares managed private deployment files to the previous release and records the result in the changelog field `<!-- private-deployment-files: true -->` or `false`. Describe the user-facing impact in both languages. The release workflow verifies this field against Git.

1. From a clean main checkout, run `pnpm version patch`, `minor`, or `major`.
   The version hook opens the Git editor with a draft for the new version.
   Write the English summary followed by its Chinese translation and save.
   pnpm includes the changelog and package version in the tagged commit.
   An editor failure or an empty language section cancels the bump.
   For unattended releases, commit a completed entry first or set `GIT_EDITOR`
   to a command that fills the supplied Markdown file.
2. Review the tagged commit and run `git push --atomic origin main --follow-tags`.
3. Open the Actions run for the tag. It checks the version and build, copies the
   changelog entry into the run summary and the GitHub Release, and runs GoReleaser
   (`.goreleaser.yaml`) to upload CLI archives, `SHA256SUMS.txt`, and shell completions.
   Configure optional repository Actions secrets to sync package managers automatically:
   - `HOMEBREW_TAP_TOKEN`: fine-grained personal access token with **Contents: Read and write** on `Honahec/homebrew-tap` (updates `Casks/homelab.rb`).
   - `AUR_KEY`: unencrypted Ed25519 SSH private key registered on `aur.archlinux.org` (updates `homelab-bin`).
   If either secret is unset, GoReleaser skips that upload while still publishing the GitHub Release.
   The release job then advances the `latest` install branch to the commit identified by
   the latest published stable tag. Each version keeps its own tag.

For a local deployment of the latest published version, fetch the tags and
check out the tag shown in [Releases](https://github.com/Honahec/homelab-console/releases/latest).
Install dependencies with `pnpm install --frozen-lockfile`, sign in with
Wrangler, and run `pnpm run deploy`.


## Document breaking changes

For an incompatible change to the supported configuration, sign-in, deployment
or operator interface, bump the major version. In each affected changelog
bullet, start the English entry with `**Breaking:**` and its translation with
`**破坏性变更：**`. Describe who is affected, what to change, and whether to
do it before or after deploying. Link a migration guide for longer procedures.
For example:

    - **Breaking:** Rename OLD_KEY to NEW_KEY in Worker secrets before upgrading.
    - **破坏性变更：** 升级前，将 Worker 密钥 OLD_KEY 重命名为 NEW_KEY。

Use `!` or a `BREAKING CHANGE:` footer in the corresponding conventional commit.
The version dialog shows all intervening entries for a skipped release.
