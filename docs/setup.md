# Set up the console

**English** | [中文](setup.zh.md)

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

Use **Deploy to Cloudflare** in the README and select GitHub to install an
independent copy. Supply the three Worker secrets in the installer and accept
the detected build and deploy commands. Generate `SESSION_SECRET` with
`openssl rand -hex 32`. Match the GitHub App callback to the deployed hostname.

To deploy from a GitHub fork, fork the repository with **Copy the main branch
only** cleared. In Workers & Pages, connect the existing repository and set
the production branch to `latest`, the build command to `pnpm run build` and
the deploy command to `pnpm run deploy`. Configure the same three Worker
secrets. A main-only fork can create `latest` at the upstream release tag.

## Update an installed console

Open the version button on the sign-in screen or dashboard.
The console checks for a stable release on each visit. Review the changes
since your running version. For a major upgrade or a marked breaking change,
complete any migration steps and acknowledge them before confirming.

Install the GitHub App on the **console source repository** as well as your
private homelab. To apply an update, sign in as a user with push access and
grant the App Contents write access on the console repository. Installations that fast-forward to release tags can also need Workflows write
access if the release updates workflows.
The console detects the source repository and Workers Builds branch at build
time. If detection is unavailable, set the Worker variables `CONSOLE_REPOSITORY`
(`owner/repository`) and `CONSOLE_BRANCH` to the GitHub repository and branch
connected under **Settings → Builds**. Keep this configuration in Wrangler
when managing Worker variables from source.

Confirming updates the connected branch. A fork following `latest` advances
to the tagged commit. For standalone copies, the console applies the release's
file changes in a single commit, preserving installation workflows. Resolve
overlapping local edits or branch protection requirements in GitHub. Follow
the build in Cloudflare, then refresh to verify the running version. If a
build fails, inspect and retry it from Workers Builds. For an installation in the upstream
repository, connect Workers Builds to its dedicated `production` branch,
initialized at a stable release tag. The operator confirms updates in the
same dialog. Each confirmation fast-forwards `production` to the reviewed
tag. Publishing a release advances `latest` for new installations. For GitLab or deployments without a
connected GitHub source, deploy the published tag using your deployment tool.
If you previously enabled the v1.0.1 scheduled updater in your own copy,
remove its `.github/workflows/update-console.yml` to switch to confirmation-only updates.

### Sync the Starter with a private project

If an update includes private deployment files, the update dialog names the
private project and offers to open a PR. Once the new console is running,
review and merge that PR in GitHub. On opening a project, the dashboard reads `.homelab-starter-version` from the private repository’s main branch. A missing or older version requires a migration PR. Releases that only change the console keep the same deployment version. When an update is needed, choose **创建迁移 PR** on the dashboard, or **查看迁移 PR** to review an existing request. The notice disappears once the deployment files are current. Grant the GitHub App Contents and Pull requests write access,
plus Workflows write access for workflow changes.

Edit inventory, services, ports and sites in `config/<host>.cue`. The Starter
maintains the root CUE schema and output rules, CLI, workflows and deployment
scripts. `config/00-package.cue` declares the package for an empty inventory.
README, license and ignore rules are seeded once. The Starter PR records its
release in `.homelab-starter-version`. Existing projects can keep using the
old layout until the migration PR is merged. Non-overlapping edits to managed
text files are carried forward. If edits overlap, reconcile the named file
with the release in a private PR and retry, or upgrade the console separately.

#### Prepare a migration from an older console

An older console can keep using the existing private layout while you prepare
the migration. On a machine with Node 24, pnpm and GitHub CLI, clone the
console repository and run the migration tool from its root. Use the published
stable tag you plan to deploy in place of `vX.Y.Z`.

```sh
gh auth login
pnpm install --frozen-lockfile
pnpm starter:migrate OWNER/PRIVATE-REPOSITORY vX.Y.Z
```

The command opens or reuses a PR in the specified private project. Review the
changes and wait for its checks. Keep the PR open while upgrading the console,
verify the new console opens the existing project, then merge the private PR.
If the console deployment fails, leave the PR open and retry the deployment.
If your GitHub CLI token needs permission to change workflows, run
`gh auth refresh -h github.com -s workflow`.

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
