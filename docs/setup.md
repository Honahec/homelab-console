# Set up the console

**English** | [中文](setup.zh.md)

The console opens in English. Choose **中文** in the language selector to use Simplified Chinese. Your browser remembers the selection.

## Required setup

Complete these two steps to sign in and bind a private homelab repository.

### Configure GitHub sign-in

Register a GitHub App with expiring user access tokens. Set its callback to `https://<console-host>/api/auth/callback`. Keep the App’s client ID and generate a client secret for the Cloudflare installer. [GitHub Apps settings](https://github.com/settings/apps)

Under **Permissions & events → Repository permissions**, grant the permissions needed for the features you use. Use **Read and write** for write operations. GitHub applies these settings to the repositories selected for the installation.

| Feature | Repository permissions |
| --- | --- |
| Update the console from its dashboard | **Contents** on the console source. Grant **Checks** read access to see Cloudflare build progress. **Workflows** also applies when advancing a branch changes workflow files. |
| Edit private configuration and open migration PRs | **Contents** and **Pull requests**. Include **Workflows** when updating files in `.github/workflows/`. |
| Run deployments and manage hosts | **Actions** to dispatch workflows and read runs and logs. **Environments** to manage host variables and secrets in the private project’s `production` environment. |
| Create a new private project from the console | Add **Administration**. Initialization creates the `production` environment and renames the default branch to `main` when necessary. |

Open **Install App** and choose **Only select repositories**. Grant the App access to **both** the **console source repository** connected to Cloudflare (your installed copy or fork) and the **private homelab repository** you will manage. Add each repository once it exists. If they have different owners, allow installation on other accounts and install the App under each owner. The signed-in user also needs access to perform the operation. [Installed GitHub Apps](https://github.com/settings/installations)

### Deploy and connect a project

1. Choose **Deploy to Cloudflare** in the README, select GitHub and accept the detected build commands. Set the Worker secrets `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `SESSION_SECRET`. Generate the last value with `openssl rand -hex 32`. [Deploy from the README](../README.md)
2. Set the App callback to the actual Worker hostname, add the newly created console source repository to the App installation and choose **Sign in with GitHub** in the console.
3. Choose **Bind existing project** and enter the private repository’s `owner/repository` (default branch `main`), or choose **Create private project** to create one under your personal account. For a new project, use a GitHub plan that supports private environments. If initialization pauses for repository access, add the new repository to the App installation and choose **Continue initializing _owner/repository_**.

## Optional setup

Configure these features only when needed. Docker Hub lookups, private GHCR lookups, and operation logs run on Cloudflare Workers or GitHub Actions with no host resource overhead. Cloudflare Tunnel direct reads run two lightweight services on the target host.

### Authenticate Docker Hub image lookups

To use your Docker Hub account for `:latest` lookups, create a personal access token with **Repo Public Read-only** permission. In the console Worker’s **Settings → Variables and Secrets**, add your Docker ID as `DOCKERHUB_USERNAME` and the token as `DOCKERHUB_TOKEN`. Set both to **Secret**. [Create a Docker Hub token](https://docs.docker.com/security/access-tokens/personal-access-tokens/)

Without `DOCKERHUB_TOKEN`, the Worker looks up public images anonymously. Docker Hub’s per-IP request limit still applies to authenticated requests. [Docker Hub limits](https://docs.docker.com/docker-hub/usage/)

### Look up private GHCR images

Enter a GHCR image ending in `:latest` to pin its current digest. To query private images directly from the Worker, create a classic GitHub personal access token with `read:packages` and access to the package. In the Worker's **Settings → Variables and Secrets**, add the token as the `GHCR_TOKEN` secret and its GitHub username as `GHCR_USERNAME`. The Worker uses that token for lookups by the signed-in account matching the username. [GitHub Container registry authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry)

If the Worker cannot access the image, the console can run the lookup in the bound private project. Merge the deployment files update to install that workflow in an existing project. The workflow uses the deployment's `GHCR_TOKEN` Actions secret and optional `GHCR_USERNAME` variable. You can also grant the project access under **Manage Actions access** in the package settings so the workflow can use its `GITHUB_TOKEN`.

The Actions lookup runs in `production` and follows its required reviewers and wait timers. If it uses a custom deployment protection rule, use an authorized Worker token or enter the digest directly. [GitHub environment protection rules](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments#interaction-with-protection-rules)

### Read host environment values over Cloudflare Tunnel

Configure this per host to read its values in one Worker request. Merge the Starter update and deploy the host first.

**Estimated host footprint:** ~30–45 MB RAM total (~5 MB for `homelab-env-reader`, ~25–40 MB for `cloudflared`), ~50 MB disk for binaries, and negligible idle CPU.

#### Automated setup in the console

1. Open **Servers**, select an active managed host, and choose **Set up Cloudflare Tunnel**.
2. Review the planned actions and enter your Cloudflare Account ID and a one-time API token with Account permissions **Cloudflare Tunnel: Edit**, **Connectivity Directory: Edit**, and **Workers Scripts: Edit**. The console uses the token once and never stores it.
3. Select **Authorize and configure**. The console creates or reuses the Tunnel and HTTP VPC Service (`127.0.0.1:9786`), attaches the VPC binding and reader secret to the console Worker, encrypts the host tokens with the host's `age` key, and runs GitHub Actions to install and start `homelab-env-reader` and `homelab-cloudflared` on the host.

#### Manual setup

If you prefer to manage `cloudflared` and Worker bindings yourself, run `cloudflared` on the same machine as the environment reader. [Workers VPC setup](https://developers.cloudflare.com/workers-vpc/get-started/)

1. On the host, install the updated CLI from its uploaded release. Generate a token with `openssl rand -hex 32` and save it to `/srv/homelab/env/.reader-token` with mode `0600`, owned by the account that can read the host environment files.

   ```sh
   candidate=$(readlink -f /srv/homelab/candidate)
   sudo install -m 0755 "$(dirname "$candidate")/homelab" /usr/local/bin/homelab-env-reader
   ```

2. Run the reader under that account, replacing `demo` with the host ID. Use the same command in a service manager to keep it running. It listens on `127.0.0.1:9786`.

   ```sh
   /usr/local/bin/homelab-env-reader serve-env --host demo --token-file /srv/homelab/env/.reader-token
   ```

3. Create an HTTP VPC Service through the host’s tunnel targeting `127.0.0.1` on port `9786`. In the console Worker, name the binding `HOMELAB_ENV_<repository ID>_<HOST_ID>`. Uppercase the host ID and replace hyphens with underscores. For repository `123456789` and host `demo`, use `HOMELAB_ENV_123456789_DEMO`. Add the reader token as the Worker secret `HOMELAB_ENV_TOKEN_123456789_DEMO`. You can look up the numeric repository ID with `gh api repos/OWNER/REPOSITORY --jq .id`. [Adding VPC bindings](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/#workers-binding-configuration)

The console checks repository write access and uses the direct read when the requested `main` revision has been uploaded to the host. The host encrypts the values for the browser. The console uses Actions for protected `production` environments and when the direct path is unavailable.

### Configure operation logs and request traces

In the console Worker's **Settings → Variables and Secrets**, add two secrets. Set `OBSERVABILITY_ACCOUNT_ID` to your Cloudflare account ID. Create an API token restricted to that account with **Workers Observability Write** permission and set it as `OBSERVABILITY_API_TOKEN`. Cloudflare requires this permission to query telemetry. The console filters results on the server for the verified project. [Cloudflare query permissions](https://developers.cloudflare.com/api/resources/workers/subresources/observability/subresources/telemetry/methods/query/)

## Update an installed console

Before upgrading from a version using Durable Objects, configure the two secrets above and save any older operation records you need to keep. Deploying the updated Worker permanently removes the old `OperationLog` namespace and its SQLite data through a Wrangler migration. The updated page shows records within Cloudflare Observability’s retention period.

Open the version in the dashboard, review the release notes and confirm the update. The dialog tracks the submitted commit through Cloudflare Workers Builds, including after a page refresh. Once the running Worker reports the new version, choose **Refresh to use the new version** to load it. When a release changes private deployment files, you can also create a PR in your bound repository. If you upgrade the console first, open the project and choose **Create migration PR** or **View migration PR** when prompted. Review and merge the PR after its checks pass.

For fork deployments, permission errors or migration from an older installation, see the [operations guide](operations.md).
