import { ConsoleError } from "./console-error.ts";
import type { Context } from "hono";
import { z } from "zod";
import { defaultBranch, fileAt, repository } from "./github.ts";
import type { Environment } from "./session.ts";
import {
  changedFiles,
  compare,
  installed,
  releaseInfo,
  releaseTree,
  stable,
  treeAt,
  upstream,
} from "./updates.ts";

import { privateFilePath } from "../shared/deployment-notes.ts";
import { mergeCustomFiles } from "./starter-merge.ts";

export const starterMarker = ".homelab-starter-version";
declare const __PRIVATE_DEPLOYMENT_VERSION__: string;
export const installedDeployment = typeof __PRIVATE_DEPLOYMENT_VERSION__ === "string"
  ? __PRIVATE_DEPLOYMENT_VERSION__ : installed;
const legacy = "v1.0.0";
const lastUntracked = "v1.1.2";
type Target = ReturnType<typeof repository>;
type Tree = Awaited<ReturnType<typeof treeAt>>;

async function starterAt(client: Target["client"], ref: string) {
  const tree = await treeAt(client, upstream, ref);
  const files: Tree = new Map();
  const legacyLayout = !tree.has("starter/homelab-schema.cue");
  for (const entry of tree.values()) {
    const path = privateFilePath(entry.path, legacyLayout);
    if (!path) continue;
    files.set(path, entry);
  }
  if (
    !files.has(legacyLayout ? "config/schema.cue" : "homelab-schema.cue") ||
    files.has(starterMarker)
  )
    throw new ConsoleError(409, "发布版本缺少有效的 Starter。", "invalidStarter");
  return files;
}

// Earlier installations have no marker. All tags through v1.1.2 used one
// of these two file versions. Recognize either without adopting local edits.
export function legacyBaseline(oldest: Tree, recent: Tree, local: Tree) {
  const base = new Map(oldest);
  for (const path of new Set([...oldest.keys(), ...recent.keys()])) {
    const entry = recent.get(path);
    if (entry && entry.sha === local.get(path)?.sha) base.set(path, entry);
    else if (!entry && !local.has(path)) base.delete(path);
  }
  return base;
}

export async function syncStarter(c: Context<Environment>) {
  const { tag, acknowledgeBreaking } = z
    .object({
      tag: z.string().regex(stable),
      acknowledgeBreaking: z.boolean(),
    })
    .parse(await c.req.json());
  let deployment = installedDeployment;
  if (tag !== installed) {
    const info = await releaseInfo();
    if (!info.releases.length || tag !== info.latest || (info.breaking && !acknowledgeBreaking))
      throw new ConsoleError(409, "请重新检查版本并确认迁移说明。", "confirmMigration");
    deployment = info.releases.find((release) => release.deploymentFiles)?.tag ?? deployment;
  }

  const result = await prepareStarterPull(repository(c), tag, deployment);
  return c.json({ pull: result.pull }, result.created ? 201 : 200);
}

async function readVersion(target: Target, ref: string, tag: string) {
  let baseline: string;
  try {
    baseline = (await fileAt(target, starterMarker, ref)).trim();
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 404) return undefined;
    throw error;
  }
  if (!stable.test(baseline))
    throw new ConsoleError(409, "请检查私库中的部署文件版本记录：" + starterMarker, "invalidVersionMarker", { path: starterMarker });
  if (compare(baseline, tag) > 0)
    throw new ConsoleError(409, "私库的部署文件版本高于当前控制台版本，请先检查控制台更新。", "newerDeployment");
  return baseline;
}

async function openMigration({ client, owner, repo }: Target, branch: string) {
  const { data } = await client.request("GET /repos/{owner}/{repo}/pulls", {
    owner, repo, base: defaultBranch, head: owner + ":" + branch, state: "open",
  });
  return data.find((pr) => pr.head.repo?.id === pr.base.repo.id)?.html_url;
}

export async function starterStatus(c: Context<Environment>) {
  const target = repository(c);
  const version = await readVersion(target, defaultBranch, installed);
  if (version && compare(version, installedDeployment) >= 0)
    return c.json({ state: "current", pull: null });

  const pull = await openMigration(target, "starter-sync/" + installedDeployment);
  return c.json({ state: pull ? "open" : "required", pull: pull ?? null });
}

export async function prepareStarterPull(target: Target, tag: string, deployment = tag): Promise<{ pull: string | null; created?: boolean }> {
  const { client, owner, repo } = target;
  const dest = { owner, repo };
  const { data: head } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
    ...dest, ref: defaultBranch,
  });
  const baseline = await readVersion(target, head.sha, tag);
  if (baseline && compare(baseline, deployment) >= 0) return { pull: null };
  const branch = "starter-sync/" + deployment;
  const open = await openMigration(target, branch);
  if (open) return { pull: open };

  const local = await treeAt(client, dest, head.commit.tree.sha);
  const { data: release } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
    ...upstream,
    ref: tag,
  });
  const [old, next] = await Promise.all([
    starterAt(client, baseline ?? legacy),
    starterAt(client, release.sha),
  ]);
  const base = baseline ? old : legacyBaseline(old, await starterAt(client, lastUntracked), local);
  // The original GraphQL seed gave every file mode 100644. Respect the local
  // executable bit for content-only script updates.
  for (const [path, before] of base) {
    const after = next.get(path),
      here = local.get(path);
    if (here?.mode === "100644" && before.mode === "100755" && after?.mode === before.mode) {
      base.set(path, { ...before, mode: here.mode });
      next.set(path, { ...after, mode: here.mode });
    }
  }
  const merged = await mergeCustomFiles(target, base, next, local);
  for (const path of merged.keys()) local.set(path, next.get(path)!);
  const edits = changedFiles(base, next, local, true);
  const extra = [...merged]
    .filter(([, entry]) => entry.changed)
    .map(([path, { content, mode }]) => ({
      path,
      mode,
      content,
      type: "blob" as const,
    }));
  const tree = await releaseTree(
    client,
    dest,
    head.commit.tree.sha,
    release.sha,
    edits,
    [...extra, { path: starterMarker, type: "blob", mode: "100644", content: deployment + "\n" }],
  );
  const headline = "chore: sync Homelab Starter to " + tag;
  const { data: commit } = await client.request("POST /repos/{owner}/{repo}/git/commits", {
    ...dest,
    tree,
    parents: [head.sha],
    message: headline,
  });
  try {
    await client.request("POST /repos/{owner}/{repo}/git/refs", {
      ...dest,
      ref: "refs/heads/" + branch,
      sha: commit.sha,
    });
  } catch (error) {
    if (!(error instanceof Error && "status" in error && error.status === 422)) throw error;
    const concurrent = await openMigration(target, branch);
    if (concurrent) return { pull: concurrent };
    // A previous request may have created the branch but lost its response.
    const { data: saved } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
      ...dest,
      ref: branch,
    });
    if (saved.commit.tree.sha !== tree || saved.parents[0]?.sha !== head.sha)
      throw new ConsoleError(409, "请先检查私库中已有的分支 " + branch + "，处理后重试。", "existingBranch", { branch });
  }
  try {
    const { data: pr } = await client.request("POST /repos/{owner}/{repo}/pulls", {
      ...dest,
      base: defaultBranch,
      head: branch,
      title: headline,
      body:
        "Deploy the target console version before merging this Starter update into main. Older consoles read the previous private repository layout.\n\n[Release notes](https://github.com/Honahec/homelab-console/releases/tag/" +
        tag +
        ")",
    });
    return { pull: pr.html_url, created: true };
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 422) {
      const concurrent = await openMigration(target, branch);
      if (concurrent) return { pull: concurrent };
    }
    throw error;
  }
}
