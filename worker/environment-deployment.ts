import { readArtifact } from "./artifacts.ts";
import { defaultBranch, type repository } from "./github.ts";

export async function redeployedAfterEnvironmentWrite(
  target: ReturnType<typeof repository>,
  host: string,
  write: { id: number | bigint; updated_at: string },
  token: string,
) {
  const after = Date.parse(write.updated_at);
  if (!Number.isFinite(after)) return false;
  const { owner, repo, client } = target;
  const { data } = await client.request("GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs", {
    owner, repo, workflow_id: "deploy.yml", branch: defaultBranch, per_page: 20,
    exclude_pull_requests: true,
  });
  const newer = data.workflow_runs.filter((run) => Date.parse(run.updated_at) >= after);
  if (newer.some((run) =>
    run.event === "workflow_dispatch" && run.display_title === `Redeploy host ${host}` &&
    run.id > write.id && Date.parse(run.created_at) >= after,
  )) return true;

  // Check a bounded set of results to leave room for the other host status requests.
  for (const run of newer.slice(0, 8)) {
    const name = `deployment-${host}-${run.run_attempt ?? 1}`;
    const { data } = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts", {
      owner, repo, run_id: Number(run.id), name,
    }).catch(() => ({ data: undefined }));
    const artifact = data?.artifacts.find((item) => item.name === name && !item.expired &&
      Date.parse(item.created_at ?? "") >= after);
    if (!artifact) continue;
    const report = await readArtifact(target, artifact.id, "deployment-result.json", token)
      .catch(() => undefined) as { host?: string; state?: string; observedAt?: string } | undefined;
    if (report?.host === host && report.state === "verified" &&
        Date.parse(report.observedAt ?? "") >= after) return true;
  }
  return false;
}
