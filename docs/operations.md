# Console deployment and operations

**English** | [中文](operations.zh.md)

For first-time installation and routine updates, use the [setup guide](setup.md).

## Troubleshoot GitHub access

If the console reports “GitHub did not grant access to this operation”, check which repository the operation writes to. A console upgrade writes to the source connected to Cloudflare. A migration PR writes to the bound private repository.

1. Open **Permissions & events → Repository permissions** on the GitHub App registration and check the permissions table in the setup guide. For a migration PR that changes workflows, confirm **Contents**, **Pull requests** and **Workflows** are all **Read and write**. [GitHub Apps settings](https://github.com/settings/apps)
2. Under **Installed GitHub Apps → Configure** for the account or organization that owns the target, check the repository selection. When an App adds permissions, the installation owner must approve the request before GitHub grants them. [Installed GitHub Apps](https://github.com/settings/installations) · [GitHub permission guide](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)
3. Verify that the signed-in user can perform the operation on the target repository, then retry. For a new personal repository, **Repository creation** write access allows creation, but the console also provisions an environment during initialization, which requires **Administration** write access. [Create a repository](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user) · [Create an environment](https://docs.github.com/en/rest/deployments/environments#create-or-update-an-environment)

## Other deployment methods

To deploy from a GitHub fork, fork the repository with **Copy the main branch
only** cleared. In Workers & Pages, connect the existing repository and set
the production branch to `latest`, the build command to `pnpm run build` and
the deploy command to `pnpm run deploy`. Configure the same three Worker
secrets. A main-only fork can create `latest` at the upstream release tag.

The console detects the source repository and Workers Builds branch at build
time. If detection is unavailable, set the Worker variables `CONSOLE_REPOSITORY`
(`owner/repository`) and `CONSOLE_BRANCH` to the GitHub repository and branch
connected under **Settings → Builds**. Keep this configuration in Wrangler
when managing Worker variables from source. If the detected Worker name differs from
the name in its GitHub check, set the Worker variable `CONSOLE_WORKER_NAME` to the
name following `Workers Builds: ` in that check.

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

## Private repository layout and migration

Edit inventory, services, ports and sites in `config/<host>.cue`. The Starter
maintains the root CUE schema and output rules, CLI, workflows and deployment
scripts. `config/00-package.cue` declares the package for an empty inventory.
README, license and ignore rules are seeded once. The Starter PR records its
release in `.homelab-starter-version`. Existing projects can keep using the
old layout until the migration PR is merged. Non-overlapping edits to managed
text files are carried forward. If edits overlap, reconcile the named file
with the release in a private PR and retry, or upgrade the console separately.

### Prepare a migration from an older console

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

## Private projects and hosts

When adopting legacy hosts that use repository-level credentials, also grant **Variables** and **Secrets** write access to read the old variables and remove migrated repository variables and secrets.

- Select **Bind existing project** and enter the GitHub `owner/repository`.
  The console checks private visibility, a default branch of `main`, the CUE
  module, schema and outputs, and the validate, deploy and host-lifecycle
  workflows. The project should implement the host metadata and workflow
  inputs from the starter. Binding only reads the repository.
- Select **Switch project** in the sidebar. Selection is stored for 30 days in
  an encrypted, HTTP-only browser cookie tied to the signed-in user. Each
  repository operation checks the selected repository ID and private visibility
  using the user's current GitHub authorization.

Add the first host in the editor and merge the pending inventory PR in the
private project. Bootstrap the host with its trusted SSH fingerprint and a
disposable administrative SSH key. When ready, merge its service configuration.
A push that changes host files under `config/<host>.cue` deploys only the affected active hosts. Changes to shared deployment files apply to all active hosts. Keep application values under `/srv/homelab/env/` on the server.

Under **Host settings** (or `metadata.imageDelivery` in `config/<host>.cue`), choose how each host receives container images. By default (`ssh`), the GitHub Actions runner pulls images and streams them to the server over SSH. Select **Pull on server** (`direct`) to have the host pull missing images directly from registries instead. In direct mode, you can also set `metadata.imageProxy` (for example `hub.example.com`) so the host pulls `<proxy>/<source>` for every upstream image—including Docker Hub and `ghcr.io`—while keeping canonical upstream references in CUE. Actions passes temporary credentials over SSH stdin only for the registries needed by missing images: `GHCR_TOKEN` (or `GITHUB_TOKEN`) with `GHCR_USERNAME` for `ghcr.io`, optional `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` for Docker Hub, and an optional `REGISTRY_CREDENTIALS` secret (`[{"registry","username","password"}]`) for proxy or other private registries. When a proxy host is configured and its credentials are not provided in `REGISTRY_CREDENTIALS`, the host uses its existing Docker login. Temporary credentials are stored only in an ephemeral Docker config directory for the duration of the pull. Existing projects must merge the Starter update before enabling direct server pulls or a registry proxy.

Stage configuration changes across a host’s services and tabs, then open **Review host draft** to check the combined diff and create a pull request. Staged changes survive refreshes in the same browser tab. If the host already has an open console change, review that PR before submitting another.

Open a service’s **CUE** tab to edit its declaration. The editor highlights syntax, suggests fields and values from the project’s CUE schema, and marks errors by line. Use **Suggestions** or Ctrl+Space to show completions. **Format and stage** adds the edit to the host draft. For services assembled from multiple declarations, use the host’s **CUE** tab.

In **Change review**, select the PRs to queue, or open a PR to queue it on its own. The run waits for checks and required reviews on the selected commits. It validates the configuration after combining those changes with the current `main`, then updates `main` once. A conflict, failed validation, or a change to `main` during validation stops publication. Follow the run in **Deployment history**, even after closing the console.

The publish job uses the repository’s Actions token to fast-forward `main` to the validated commit. Branch rules can block that push. For projects with an older Starter that lacks queuing, review and merge in GitHub or request and review a Starter migration PR from the console.

**Deployment history** shows verified, waiting for environment variables, and partial deployment outcomes. The target revision is the commit the run tried to deploy. The last verified revision is the commit the host most recently verified. Deployment and environment writes run one at a time for each host. Wait for the write to finish before queuing a deployment that needs the new values.

When adding a service, use **Add environment variable** to enter names and initial values. For an existing service, use the same action under **Environment variables**. This requires the updated Starter and a registered host encryption key. The browser encrypts each initial value for the host before staging it in the private configuration PR. On deployment the host decrypts and fills missing keys before starting containers. Existing keys keep their current values.

In **Services → Environment variables**, select **Read host values** to show the current values in plain text. In an existing project, merge the Starter migration PR and let the host deploy the updated release first. The host reads the declared keys from its environment files and encrypts the result for this browser tab. The console connects directly when a VPC Service is configured and available. Otherwise, it starts an Actions run. Select **Refresh host values** to fetch another copy. [Cloudflare Tunnel setup](setup.md#read-host-environment-values-over-cloudflare-tunnel)

Select **Edit** beside a variable to write a new value. The dialog starts with the last value you read. When a container variable references several host variables, choose which host key to edit. A host key can supply several services. The browser encrypts the update for the host, which updates the key or appends it if missing. Change inline Compose constants through a private configuration PR.

After the write task succeeds, select **Redeploy this host** to apply the
values. You can finish several writes before deploying once. Follow the run
in the deployment history.

## Find an operation or deployment failure

Open **Operation log** in the bound project, select **Failures only**, and expand **Request details** to match a request ID. Open **Request trace** to see the request timeline. Select a row to see the request method, destination, result, start time and duration. The console queries retained Cloudflare Observability data from the last seven days. Requests from before tracing was enabled or still being ingested may have logs only. For authorization errors, check the account ID and token permissions in the [setup guide](setup.md).

For sign-in, binding failures, console updates, or operations rejected before the Worker verified the repository, search the console’s Cloudflare Workers Logs for `console.operation` and the request ID. Retention there follows the Cloudflare plan. The application records operation metadata, status and diagnostic codes. Request bodies, cookies, tokens, configuration and job output are excluded from the operation entries.

A GitHub permission hint lists permission names and access levels. A plus joins permissions required together and a slash separates alternatives. Check the App installation on the target repository and the signed-in user’s access. A 404 can also mean a resource was moved or hidden.

Open the run in **Deployment history** to see the failed job and step. The console shows a recognized cause, a suggested check and the matching log line when available. Expand the step output to see errors and warnings in context, or follow the job link for the complete log. For example, a refused SSH connection points to the listening port, while a rejected public key points to the deployment user’s authorized keys. New operation log entries include the diagnosis code when available.
