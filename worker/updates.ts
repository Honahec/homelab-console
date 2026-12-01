import { ConsoleError } from "./console-error.ts";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { unzipSync } from "fflate";
import type { ConsoleDeployment } from "../shared/console-deployment.ts";
import { deploymentNotes } from "../shared/deployment-notes.ts";
import manifest from "../package.json" with { type: "json" };
import { z } from "zod";
import { fileAt, github } from "./github.ts";
import { readSession, type Bindings, type Environment } from "./session.ts";

declare const __CONSOLE_REPOSITORY__: string;
declare const __CONSOLE_BRANCH__: string;
export const upstream = { owner: "Honahec", repo: "homelab-console" };
const official = upstream.owner + "/" + upstream.repo;
export const installed = "v" + manifest.version;
export const stable = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
export const compare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function destination(env: Bindings) {
  const name =
    env.CONSOLE_REPOSITORY ??
    (typeof __CONSOLE_REPOSITORY__ === "string" ? __CONSOLE_REPOSITORY__ : "");
  const branch =
    env.CONSOLE_BRANCH ?? (typeof __CONSOLE_BRANCH__ === "string" ? __CONSOLE_BRANCH__ : "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(name) || !branch) return null;
  // The publisher owns main, latest and release tags. Only its installation
  // branch can be advanced by the running console.
  if (name.toLowerCase() === official.toLowerCase() && branch !== "production") return null;
  const [owner, repo] = name.split("/");
  return { owner, repo, branch };
}

export function updateSummary(changelog: string, current: string) {
  const sections = changelog
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [tag, ...lines] = section.trim().split(/\r?\n/);
      const metadata = deploymentNotes(lines.join("\n"));
      return { tag, notes: metadata.notes, deploymentFiles: metadata.changed === true };
    })
    .filter((section) => stable.test(section.tag));
  const latest = sections[0]?.tag;
  if (!latest) throw new Error("Stable changelog unavailable");
  const releases = sections.filter(
    ({ tag }) => compare(tag, current) > 0 && compare(tag, latest) <= 0,
  );
  const breaking =
    releases.some(({ notes }) => /^\s*[-*] \*\*Breaking:\*\*/im.test(notes)) ||
    Number(latest.slice(1).split(".")[0]) > Number(current.slice(1).split(".")[0]);
  return { current, latest, releases, breaking, deploymentFiles: releases.some(release => release.deploymentFiles) };
}

export async function releaseInfo() {
  // The publisher only advances latest after publishing a stable tagged release.
  const response = await fetch(
    "https://raw.githubusercontent.com/" + official + "/latest/CHANGELOG.md",
    {
      cf: { cacheEverything: true, cacheTtl: 60 },
    },
  );
  if (!response.ok)
    throw new ConsoleError(502, "暂时无法读取正式版更新日志，请重新检查。", "changelogUnavailable");
  return updateSummary(await response.text(), installed);
}

type Entry = { path: string; sha: string; mode: string; type: string };
type Client = ReturnType<typeof github>;
type Repo = { owner: string; repo: string };

async function branchVersion(client: Client, target: Repo & { branch: string }) {
  const { owner, repo, branch } = target;
  const { data } = await client.request("GET /repos/{owner}/{repo}/git/ref/{ref}", {
    owner,
    repo,
    ref: "heads/" + branch,
  });
  const head = data.object.sha;
  const pkg = JSON.parse(await fileAt({ client, owner, repo }, "package.json", head));
  if (pkg.name !== manifest.name || !stable.test("v" + pkg.version))
    throw new ConsoleError(409, "请核对控制台部署仓库和生产分支。", "checkDestination");
  return { head, tag: "v" + pkg.version };
}

declare const __CONSOLE_WORKER_NAME__: string;
async function checkDeployment(
  client: Client,
  target: Repo & { branch: string },
  env: Bindings,
): Promise<ConsoleDeployment | null> {
  const { head, tag } = await branchVersion(client, target);
  if (tag === installed) return null;
  const { owner, repo } = target;
  const commit = "https://github.com/" + owner + "/" + repo + "/commit/" + head;
  if (compare(tag, installed) < 0)
    throw new ConsoleError(409, "部署分支版本低于运行版本，请检查生产分支。", "olderBranch");

  const worker =
    env.CONSOLE_WORKER_NAME ??
    (typeof __CONSOLE_WORKER_NAME__ === "string" ? __CONSOLE_WORKER_NAME__ : manifest.name);
  // GitHub app ID of Cloudflare Workers and Pages.
  const appId = 85455;
  const checkName = "Workers Builds: " + worker;
  try {
    const { data } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", {
      owner,
      repo,
      ref: head,
      app_id: appId,
      check_name: checkName,
      filter: "latest",
      per_page: 100,
    });
    const check = data.check_runs
      .filter((run) => run.head_sha === head && run.app?.id === appId && run.name === checkName)
      .sort((a, b) => Number(b.id) - Number(a.id))[0];
    let state: ConsoleDeployment["state"] = "waiting";
    if (check?.status === "completed") {
      if (check.conclusion === "success") state = "built";
      else if (["cancelled", "skipped", "neutral"].includes(check.conclusion ?? ""))
        state = "cancelled";
      else state = "failed";
    } else if (check) {
      state = check.status === "in_progress" ? "building" : "queued";
    }
    const details = check?.details_url;
    return {
      tag,
      commit,
      state,
      details: details?.startsWith("https://dash.cloudflare.com/") ? details : null,
    };
  } catch (error) {
    // Keep the submitted revision visible even when the app cannot read checks.
    if (error instanceof Error && "status" in error && error.status === 401) throw error;
    const denied =
      error instanceof Error && "status" in error && [403, 404].includes(Number(error.status));
    return { tag, commit, state: denied ? "noAccess" : "unavailable", details: null };
  }
}

export async function checkUpdates(c: Context<Environment>) {
  const info = await releaseInfo();
  const target = destination(c.env);
  const session = target && info.releases.length ? await readSession(c) : null;
  if (session) c.set("session", session);
  const summary = { ...info, managed: Boolean(target) };
  try {
    const deployment =
      target && session ? await checkDeployment(github(session.token), target, c.env) : null;
    return c.json({ ...summary, deployment });
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 401) throw error;
    return c.json({
      ...summary,
      deployment: null,
      deploymentErrorCode: error instanceof ConsoleError ? error.code : "deploymentBranchUnreadable",
      deploymentErrorValues: error instanceof ConsoleError ? error.values : undefined,
      deploymentError:
        error instanceof HTTPException
          ? error.message
          : "无法读取部署分支。请检查 GitHub App 的仓库读取权限，然后重新检查。",
    });
  }
}

export async function treeAt(client: Client, repo: Repo, tree_sha: string) {
  const { data } = await client.request("GET /repos/{owner}/{repo}/git/trees/{tree_sha}", {
    ...repo,
    tree_sha,
    recursive: "1",
  });
  if (data.truncated)
    throw new ConsoleError(409, "目录过大，无法核对所有文件。请手动合并此版本。", "treeTooLarge");
  return new Map(data.tree.map((entry) => [entry.path, entry]));
}

function conflict(path: string): never {
  throw new ConsoleError(409, "请先手动合并有本地变更的路径：" + path, "mergePath", { path });
}

export function changedFiles(
  base: Map<string, Entry>,
  next: Map<string, Entry>,
  local: Map<string, Entry>,
  includeWorkflows = false,
) {
  const edits: { path: string; entry?: Entry }[] = [];
  const same = (a?: Entry, b?: Entry) => a?.sha === b?.sha && a?.mode === b?.mode;
  for (const path of new Set([...base.keys(), ...next.keys()])) {
    if (!includeWorkflows && (path === ".github" || path.startsWith(".github/"))) continue;
    const before = base.get(path),
      after = next.get(path),
      here = local.get(path);
    if (same(before, after) || same(here, after)) continue;
    if ((before?.type === "tree" || !before) && (after?.type === "tree" || !after)) continue;
    if (
      !same(here, before) ||
      [before, after].some((e) => e && !["100644", "100755"].includes(e.mode) &&
        !(path === "CLAUDE.md" && e.mode === "120000"))
    )
      conflict(path);
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      const parent = local.get(path.slice(0, i));
      if (parent && parent.type !== "tree") conflict(parent.path);
    }
    edits.push({ path, entry: after });
  }
  return edits;
}

type Write = {
  path: string;
  mode: "100644" | "100755" | "120000";
  type: "blob";
  sha?: string | null;
  content?: string;
};

export async function releaseTree(
  client: Client,
  target: Repo,
  baseTree: string,
  release: string,
  edits: ReturnType<typeof changedFiles>,
  extra: Write[] = [],
) {
  // A single archive also keeps large text-only releases within Workers' subrequest budget.
  const response = await fetch("https://codeload.github.com/" + official + "/zip/" + release);
  if (!response.ok) throw new Error("Release archive unavailable");
  const wanted = new Set(edits.map(edit => edit.entry?.path));
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()), {
    filter: (file) => wanted.has(file.name.slice(file.name.indexOf("/") + 1)),
  });
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const tree: Write[] = [...extra];
  for (const { path, entry } of edits) {
    const item: Write = {
      path,
      type: "blob" as const,
      mode: entry?.mode === "120000" ? "120000" : entry?.mode === "100755" ? "100755" : "100644",
    };
    if (!entry) {
      tree.push({ ...item, sha: null });
      continue;
    }
    const bytes = files[upstream.repo + "-" + release + "/" + entry.path];
    if (!bytes) throw new Error("Release archive does not contain " + path);
    if (entry.mode === "120000" && (path !== "CLAUDE.md" || decoder.decode(bytes) !== "AGENTS.md"))
      conflict(path);
    // Verify archive bytes against Git, including files affected by export filters.
    const header = new TextEncoder().encode("blob " + bytes.length + "\0");
    const blob = new Uint8Array(header.length + bytes.length);
    blob.set(header);
    blob.set(bytes, header.length);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", blob)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    if (digest !== entry.sha) conflict(path);
    try {
      tree.push({ ...item, content: decoder.decode(bytes) });
    } catch {
      let encoded = "";
      for (let i = 0; i < bytes.length; i += 8192)
        encoded += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const { data } = await client.request("POST /repos/{owner}/{repo}/git/blobs", {
        ...target,
        content: btoa(encoded),
        encoding: "base64",
      });
      tree.push({ ...item, sha: data.sha });
    }
  }
  const { data } = await client.request("POST /repos/{owner}/{repo}/git/trees", {
    ...target,
    base_tree: baseTree,
    tree,
  });
  return data.sha;
}

async function copyRelease(
  client: Client,
  target: Repo,
  head: string,
  tag: string,
  release: string,
) {
  const commit = async (repo: Repo, ref: string) =>
    (await client.request("GET /repos/{owner}/{repo}/commits/{ref}", { ...repo, ref })).data;
  const [oldCommit, newCommit, localCommit] = await Promise.all([
    commit(upstream, installed),
    commit(upstream, release),
    commit(target, head),
  ]);
  const [base, next, local] = await Promise.all([
    treeAt(client, upstream, oldCommit.commit.tree.sha),
    treeAt(client, upstream, newCommit.commit.tree.sha),
    treeAt(client, target, localCommit.commit.tree.sha),
  ]);
  const edits = changedFiles(base, next, local);
  const tree = await releaseTree(client, target, localCommit.commit.tree.sha, release, edits);
  return (
    await client.request("POST /repos/{owner}/{repo}/git/commits", {
      ...target,
      tree,
      parents: [head],
      message: "chore: update Homelab Console to " + tag,
    })
  ).data.sha;
}

export async function applyUpdate(c: Context<Environment>) {
  const target = destination(c.env);
  if (!target) throw new ConsoleError(409, "请在部署来源仓库管理此实例的版本。", "manageAtSource");
  const input = z
    .object({ tag: z.string().regex(stable), acknowledgeBreaking: z.boolean() })
    .parse(await c.req.json());
  const info = await releaseInfo();
  if (
    !info.releases.length ||
    input.tag !== info.latest ||
    (info.breaking && !input.acknowledgeBreaking)
  )
    throw new ConsoleError(409, "请重新检查目标版本并确认迁移说明。", "confirmTarget");
  const client = github(c.get("session").token);
  const { owner, repo, branch } = target;
  const dest = { owner, repo };
  const { data: metadata } = await client.request("GET /repos/{owner}/{repo}", dest);
  if (
    metadata.full_name.toLowerCase() !== (owner + "/" + repo).toLowerCase() ||
    !metadata.permissions?.push
  )
    throw new ConsoleError(403, "需要控制台部署仓库的写权限。请检查 GitHub App 的仓库授权。", "repoWriteRequired");
  const ref = "heads/" + branch;
  const { head, tag } = await branchVersion(client, target);
  const result = (sha: string) =>
    c.json({ commit: "https://github.com/" + metadata.full_name + "/commit/" + sha });
  if (tag === input.tag) return result(head);
  if (tag !== installed)
    throw new ConsoleError(409, "部署分支和运行版本不一致，请核对 Cloudflare 的生产分支和构建记录。", "deploymentMismatch");
  const { data: release } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
    ...upstream,
    ref: input.tag,
  });
  const tracksTags =
    metadata.full_name.toLowerCase() === official.toLowerCase() ||
    (metadata.source?.full_name.toLowerCase() === official.toLowerCase() && branch === "latest");
  const sha = tracksTags
    ? release.sha
    : await copyRelease(client, dest, head, input.tag, release.sha);
  await client.request("PATCH /repos/{owner}/{repo}/git/refs/{ref}", {
    ...dest,
    ref,
    sha,
    force: false,
  });
  return result(sha);
}
