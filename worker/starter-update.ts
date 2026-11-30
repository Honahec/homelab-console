import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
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
    throw new HTTPException(409, { message: "发布版本缺少有效的 Starter。" });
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
  if (tag !== installed) {
    const info = await releaseInfo();
    if (!info.releases.length || tag !== info.latest || (info.breaking && !acknowledgeBreaking))
      throw new HTTPException(409, { message: "请重新检查版本并确认迁移说明。" });
  }

  const result = await prepareStarterPull(repository(c), tag);
  return c.json({ pull: result.pull }, result.created ? 201 : 200);
}

async function inspectStarter(target: Target, tag: string) {
  const { client, owner, repo } = target;
  const dest = { owner, repo };
  const { data: head } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
    ...dest,
    ref: defaultBranch,
  });
  const local = await treeAt(client, dest, head.commit.tree.sha);
  const baseline = local.has(starterMarker)
    ? (await fileAt(target, starterMarker, head.sha)).trim()
    : undefined;
  if (baseline !== undefined && !stable.test(baseline))
    throw new HTTPException(409, { message: "请检查私库中的部署文件版本记录：" + starterMarker });
  if (baseline && compare(baseline, tag) > 0)
    throw new HTTPException(409, { message: "私库的部署文件版本高于此中台，请先检查中台更新。" });
  if (baseline === tag) return { state: "current" as const };

  const branch = "starter-sync/" + tag;
  const existing = async () => {
    const { data } = await client.request("GET /repos/{owner}/{repo}/pulls", {
      ...dest,
      base: defaultBranch,
      head: owner + ":" + branch,
      state: "open",
    });
    return data.find((pr) => pr.head.repo?.id === pr.base.repo.id)?.html_url;
  };
  const open = await existing();
  if (open) return { state: "open" as const, pull: open };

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
  // A project can already contain a release change that was applied by hand.
  // Record the new baseline when its tracked files changed, so subsequent
  // syncs compare against the version actually integrated by the operator.
  const templateChanged = [...new Set([...base.keys(), ...next.keys()])].some((path) => {
    const before = base.get(path),
      after = next.get(path);
    return (
      (before?.type === "blob" || after?.type === "blob") &&
      (before?.sha !== after?.sha || before?.mode !== after?.mode)
    );
  });
  if (!edits.length && !merged.size && !(baseline && templateChanged))
    return { state: "current" as const };

  return { state: "required" as const, head, release, edits, merged, existing, branch };
}

export async function starterStatus(c: Context<Environment>) {
  const plan = await inspectStarter(repository(c), installed);
  return c.json({ state: plan.state, pull: plan.state === "open" ? plan.pull : null });
}

export async function prepareStarterPull(target: Target, tag: string): Promise<{ pull: string | null; created?: boolean }> {
  const plan = await inspectStarter(target, tag);
  if (plan.state !== "required") return { pull: plan.state === "open" ? plan.pull : null };
  const { head, release, edits, merged, existing, branch } = plan;
  const { client, owner, repo } = target;
  const dest = { owner, repo };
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
    [...extra, { path: starterMarker, type: "blob", mode: "100644", content: tag + "\n" }],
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
    const concurrent = await existing();
    if (concurrent) return { pull: concurrent };
    // A previous request may have created the branch but lost its response.
    const { data: saved } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
      ...dest,
      ref: branch,
    });
    if (saved.commit.tree.sha !== tree || saved.parents[0]?.sha !== head.sha)
      throw new HTTPException(409, {
        message: "请先检查私库中已有的分支 " + branch + "，处理后重试。",
      });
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
      const concurrent = await existing();
      if (concurrent) return { pull: concurrent };
    }
    throw error;
  }
}
