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

1. Open the **Deploy to Cloudflare** button in the [README](../README.md).
   Choose your Cloudflare and Git accounts, then select a name for the Worker
   and the repository that will hold your copy of the console.
2. Enter the GitHub App's client ID and client secret as `GITHUB_CLIENT_ID`
   and `GITHUB_CLIENT_SECRET`. For `SESSION_SECRET`, generate a separate random
   key with `openssl rand -hex 32`. Accept the detected build and deploy commands.
3. Open the workers.dev URL shown after deployment. To use your own hostname,
   add a Custom Domain under the Worker's **Settings → Domains & Routes**.
   Set the GitHub App callback to `https://<your-console-host>/api/auth/callback`
   for the hostname you chose, then sign in to the console.

## Update an installed console

Starting with v1.0.1, GitHub installations include **Update installed console**
under Actions in the console source repository created by the deploy button.
It checks the upstream stable release daily. Choose **Run workflow** on the
default branch for an immediate check. Enable Actions if your repository asks.
If the template import omitted the workflow, copy the
[update workflow](https://github.com/Honahec/homelab-console/blob/latest/.github/workflows/update-console.yml)
to the same path on your default branch.

The updater applies the changes between version tags in your installation
repository. It pushes the update to the default branch, which must be the
branch connected to Cloudflare Workers Builds. The next successful build
publishes the new version to your existing Worker. You can follow the
deployment under the Worker's **Deployments** tab.

The job needs permission to push application files to that branch. If an
upstream change conflicts with your local edits, the job stops before pushing.
Resolve the conflicting changes in a branch and merge them as an ordinary
update. Repository workflows stay under your control. Disable the scheduled
workflow in GitHub Actions to manage upgrades manually. GitLab installations
can track the same [release tags](https://github.com/Honahec/homelab-console/releases)
and apply them to their connected production branch.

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
