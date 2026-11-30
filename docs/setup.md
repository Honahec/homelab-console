# Set up the console

Create a GitHub App with a callback at `https://<console-host>/api/auth/callback`.
Enable expiring user access tokens. Install the App in the account that owns
the private project and grant it access to that project. To serve multiple
GitHub accounts, allow the App to be installed by those accounts.

Grant repository write permissions for Contents, Pull requests, Actions and
Environments. The repository creation flow also needs Administration (or
Repository creation) write permission and Workflows write permission to seed
the three Actions workflows. For migration of legacy host credentials, grant
repository Variables and Secrets write permissions. GitHub applies both the
user's own privileges and the App's installation permissions.
[Creating a repository](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user)

Configure Worker secrets named `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and
`SESSION_SECRET`. Use at least 32 random bytes for the session key. For local
development, use an App with the local callback and put those values in
`.dev.vars`. By default Wrangler publishes the console at the workers.dev URL
for your account. To use your own hostname, add a Custom Domain under the
Worker's **Settings → Domains & Routes** in Cloudflare. Set the GitHub App
callback URL to match the hostname you use to sign in.

To publish from GitHub, configure the `CLOUDFLARE_API_TOKEN` Actions secret
and `CLOUDFLARE_ACCOUNT_ID` repository variable in the console repository.
The workflow checks pushes to main and pull requests. Production releases use
stable version tags such as `v1.0.0`. Before bumping the version, add a heading such as
`## v1.0.1` to the top of [CHANGELOG.md](../CHANGELOG.md) and commit the
user-facing changes and any upgrade instructions under it. Then run
`npm version patch` (or `minor` / `major`) and `git push --atomic origin main --follow-tags`.
Actions verifies the tag matches `package.json`, checks the build, deploys the
version when Cloudflare credentials are configured, and publishes that changelog entry in the Actions summary and GitHub Releases.

The README button creates a copy in your Git account and builds it in Cloudflare.
Use the detected build and deploy commands. Workers Builds can run on every
push, and the deploy command skips an already deployed package version. For a
local release, sign in with Wrangler and run `pnpm deploy`.

## Connect a project

- **Bind an existing project** by entering its GitHub `owner/repository`.
  The console checks private visibility, a default branch of `main`, the CUE
  module, schema and outputs, and the validate, deploy and host-lifecycle
  workflows. The project should implement the host metadata and workflow
  inputs from the starter. Binding only reads the repository.
- **Create a private project** by entering a repository name. The console
  creates it under your personal GitHub account, seeds the starter in one
  commit on main and provisions a production environment. Use a GitHub plan
  that supports environments in private repositories. If the App installation
  uses selected repositories, grant access to the new repository in its
  installation settings and choose **继续初始化** in the console.
- **Switch projects** from the sidebar. Selection is stored for 30 days in
  an encrypted, HTTP-only browser cookie tied to the signed-in user. Each
  repository operation checks the selected repository ID and private visibility
  using the user's current GitHub authorization.

## Operate a homelab

Add the first host in the editor and merge the pending inventory PR in the
private project. Bootstrap the host with its trusted SSH fingerprint and a
disposable administrative SSH key. When ready, merge its service configuration.
The private deploy workflow selects active hosts and records their verification
results. Keep application values under `/srv/homelab/env/` on the server.
