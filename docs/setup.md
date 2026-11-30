# Set up the console

## Configure GitHub sign-in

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

## Deploy to Cloudflare

1. [Fork Homelab Console](https://github.com/Honahec/homelab-console/fork) into
   your GitHub account. Clear **Copy the main branch only** to include
   `latest`. If you already have a main-only fork, enable Actions and run
   **Update installed console** on its default branch once to create `latest`.
2. In Cloudflare Workers & Pages, create a Worker from an **existing Git
   repository** and select your fork. Set the production branch to `latest`,
   the root directory to the repository root, the build command to `pnpm run build`
   and the deploy command to `pnpm run deploy`. Use the Worker name in
   `wrangler.jsonc` (`homelab-console`). For an existing Worker, connect the
   fork under **Settings → Builds** and select `latest` under **Branch control**.
3. Under the Worker's **Variables and Secrets**, set `GITHUB_CLIENT_ID`,
   `GITHUB_CLIENT_SECRET`, and `SESSION_SECRET` as secrets. Generate a session
   key with `openssl rand -hex 32`. Deploy the Worker, then use its workers.dev
   URL or add your own hostname under **Domains & Routes**. Match the GitHub
   App callback to the hostname you use to sign in.

### Install a standalone copy

The template installer creates a separate repository in your Git account.
Choose this option for a standalone installation. Supply the three Worker
secrets in the setup form and accept the detected build and deploy commands.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Honahec/homelab-console/tree/latest)

## Update an installed console

**GitHub forks.** Enable Actions in your fork and the scheduled **Update
installed console** workflow. It runs daily from the default branch and
fast-forwards your fork's `latest` branch to the upstream stable commit.
Cloudflare deploys pushes to that branch. Select **Run workflow** on the
default branch to check immediately. Keep local development on topic branches
based on upstream `main`. Use GitHub's **Sync fork** on `main` when you want
new development changes, then open your contribution PR against upstream `main`.

If `latest` has local commits, the sync stops for you to reconcile them.
If GitHub rejects a sync because the release changes workflow files, sync
`latest` as the fork owner, or configure the optional `FORK_SYNC_TOKEN`
Actions secret with a fine-grained token limited to your fork and write access
to **Contents** and **Workflows**. Keep Worker secrets and custom domains in
Cloudflare so your production branch can follow upstream releases directly.

**Standalone GitHub installations.** The template updater introduced in
v1.0.1 applies release differences to the default branch connected to
Cloudflare. It preserves repository workflows and stops on conflicting local
edits. If the installer omitted the workflow, copy the
[update workflow](https://github.com/Honahec/homelab-console/blob/main/.github/workflows/update-console.yml)
into the same path on your default branch. An existing standalone installation
can switch to the fork flow by connecting its existing Worker to the new fork's
`latest` branch in Cloudflare.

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
