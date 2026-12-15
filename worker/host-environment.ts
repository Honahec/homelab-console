import type { Context } from "hono";
import { ConsoleError } from "./console-error.ts";
import { hostTunnelNames } from "./cloudflare-tunnel.ts";
import { mainRevision, type repository } from "./github.ts";
import type { Environment } from "./session.ts";

export async function readEnvironmentViaVPC(
  c: Context<Environment>,
  { client, owner, repo }: ReturnType<typeof repository>,
  host: string,
  revision: string,
  payload: string,
) {
  const project = c.get("project");
  const { bindingName, tokenSecretName } = hostTunnelNames(project.id, host);
  const service = c.env[bindingName];
  const token = c.env[tokenSecretName];
  if (!service || typeof service !== "object" || typeof service.fetch !== "function" ||
      typeof token !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(token) || !c.get("canWriteProject")) return;

  const production = { owner, repo, environment_name: "production" };
  const [environment, rules] = await Promise.all([
    client.request("GET /repos/{owner}/{repo}/environments/{environment_name}", production),
    client.request("GET /repos/{owner}/{repo}/environments/{environment_name}/deployment_protection_rules", production),
  ]).catch(() => []);
  if (!environment || rules?.data.total_count !== 0) return;
  const nonBranchRules = (environment.data.protection_rules ?? []).filter(
    (rule) => rule.type !== "branch_policy",
  );
  if (nonBranchRules.length !== 0) return;

  const branchPolicy = environment.data.deployment_branch_policy;
  if (branchPolicy) {
    if (branchPolicy.custom_branch_policies) {
      const policies = await client
        .request("GET /repos/{owner}/{repo}/environments/{environment_name}/deployment-branch-policies", production)
        .catch(() => undefined);
      const allowsMain = policies?.data.branch_policies?.some(
        (policy) => policy.type === "branch" && (policy.name === "main" || policy.name === "*"),
      );
      if (!allowsMain) return;
    } else if (branchPolicy.protected_branches) {
      const mainBranch = await client
        .request("GET /repos/{owner}/{repo}/branches/{branch}", { owner, repo, branch: "main" })
        .catch(() => undefined);
      if (!mainBranch?.data.protected) return;
    } else {
      return;
    }
  }

  if ((await mainRevision(client, owner, repo)) !== revision) {
    throw new ConsoleError(409, "The host configuration changed. Reload the server.", "staleServer");
  }

  const response = await service.fetch(new Request("http://homelab.internal/environment", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Homelab-Host": host,
      "X-Homelab-Revision": revision,
    },
    body: payload,
  })).catch(() => undefined);
  if (!response) return;
  if (response.status !== 200 || response.headers.get("Content-Type") !== "application/octet-stream" || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    return;
  }
  return c.body(response.body, 200, { "Content-Type": "application/octet-stream" });
}
