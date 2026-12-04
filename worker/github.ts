import { ConsoleError } from "./console-error.ts";
import { endpointPermission, githubDenial } from "./github-diagnostics.ts";
import { Octokit } from "@octokit/core";
import { paginateRest } from "@octokit/plugin-paginate-rest";
import { parse as parseContentType } from "content-type";
import { JSONParse } from "json-with-bigint";
import type { Context } from "hono";
import type { Environment } from "./session.ts";

export const defaultBranch = "main";
export const revisionPattern = /^[a-f0-9]{40}$/;
export const hostPattern = /^(?=.{1,32}$)[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const branchPrefix = "console/";
export const protectedFiles = new Set(["schema.cue", "outputs.cue"]);
const GitHubClient = Octokit.plugin(paginateRest);
// An integer outside JavaScript's safe range needs at least 16 decimal digits.
const mayContainLargeInteger = /(?:^|[[:,])\s*-?\d{16,}\s*(?=[,\]}]|$)/;

async function readGitHubBody(stream: ReadableStream | null, contentType?: string) {
  const body = new Response(stream);
  if (!contentType) return body.text().catch(() => "");
  const { type, parameters } = parseContentType(contentType);
  if (type === "application/json" || type === "application/scim+json") {
    const text = await body.text().catch(() => "");
    try {
      // Octokit's BigInt reviver walks every property. Most GitHub payloads only need native JSON parsing.
      return mayContainLargeInteger.test(text) ? JSONParse(text) : JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (type.startsWith("text/") || (type !== "application/octet-stream" && parameters.charset?.toLowerCase() === "utf-8"))
    return body.text().catch(() => "");
  return body.arrayBuffer().catch(() => new ArrayBuffer(0));
}

export function github(token: string) {
  const client = new GitHubClient({ auth: token, request: { fetch: globalThis.fetch.bind(globalThis) } });
  client.hook.wrap("request", async (request, options) => {
    if (options.request.parseSuccessResponseBody === false) return request(options);
    const response = await request({
      ...options,
      request: { ...options.request, parseSuccessResponseBody: false },
    });
    if (response.data === null || response.data instanceof ReadableStream)
      response.data = await readGitHubBody(response.data, response.headers["content-type"]);
    return response;
  });
  client.hook.error("request", (error, options) => {
    if ("status" in error && typeof error.status === "number") {
      const response = error as { response?: { headers?: Record<string, string> } };
      throw githubDenial(error.status, new Headers(response.response?.headers), error.message,
        endpointPermission(options.method, options.url)) ?? error;
    }
    throw error;
  });
  return client;
}

export function repository(c: Context<Environment>) {
  const [owner, repo] = c.get("project").name.split("/");
  return { owner, repo, client: github(c.get("session").token) };
}

export async function mainRevision(client: Octokit, owner: string, repo: string) {
  const { data } = await client.request("GET /repos/{owner}/{repo}/git/ref/{ref}", {
    owner,
    repo,
    ref: "heads/" + defaultBranch,
  });
  return data.object.sha;
}

export function fileText(encoded: string) {
  const decoded = atob(encoded);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = decoded.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
}

export function base64(text: string) {
  const bytes = new TextEncoder().encode(text);
  const blocks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    blocks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(blocks.join(""));
}

export async function openChange(
  { owner, repo, client }: ReturnType<typeof repository>,
  input: { revision: string; host: string; title: string; source: string | null; body?: string },
  beforePull?: () => Promise<void>,
) {
  const dest = { owner, repo };
  const prefix = branchPrefix + "hosts/" + input.host + "/";
  const legacy = new RegExp("^console/" + input.host + "-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$");
  const pending = (number: number) => new ConsoleError(409, "Review the existing host change first.",
    "pendingHostChange", { host: input.host, number: String(number) });

  // The next branch is determined by the last closed PR for this host. Concurrent
  // submissions reserve the same ref even when they saw different revisions of main.
  for await (const page of client.paginate.iterator("GET /repos/{owner}/{repo}/pulls", {
    ...dest, state: "open", base: defaultBranch, per_page: 100,
  })) {
    for (const pr of page.data) {
      if (pr.head.repo?.id === pr.base.repo.id && (pr.head.ref.startsWith(prefix) || legacy.test(pr.head.ref)))
        throw pending(pr.number);
    }
  }
  // PR history also exists in repositories that delete branches after merging.
  let branch = prefix + "0";
  const { data: first } = await client.request("GET /repos/{owner}/{repo}/pulls", {
    ...dest, head: owner + ":" + branch, base: defaultBranch, state: "closed", per_page: 1,
  });
  if (first.length) {
    for await (const page of client.paginate.iterator("GET /repos/{owner}/{repo}/pulls", {
      ...dest, base: defaultBranch, state: "closed", sort: "created", direction: "desc", per_page: 100,
    })) {
      const last = page.data.find(pr => pr.head.repo?.id === pr.base.repo.id && pr.head.ref.startsWith(prefix));
      if (last) {
        branch = prefix + last.number;
        break;
      }
    }
  }
  const path = "config/" + input.host + ".cue";
  const body = input.body ?? "Created from the Homelab deployment console.";
  const { data: base } = await client.request("GET /repos/{owner}/{repo}/git/commits/{commit_sha}", {
    ...dest, commit_sha: input.revision,
  });
  const { data: tree } = await client.request("POST /repos/{owner}/{repo}/git/trees", {
    ...dest, base_tree: base.tree.sha,
    tree: [{ path, type: "blob", mode: "100644", ...(input.source === null ? { sha: null } : { content: input.source }) }],
  });
  if (tree.sha === base.tree.sha) throw new ConsoleError(409, "No configuration changes.", "noHostChanges");
  async function openPull() {
    const { data } = await client.request("GET /repos/{owner}/{repo}/pulls", {
      ...dest, base: defaultBranch, head: owner + ":" + branch, state: "open",
    });
    return data[0]?.number;
  }
  async function savedCommit() {
    const { data } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
      ...dest, ref: branch,
    });
    if (data.sha === input.revision) return false;
    if (data.commit.tree.sha === tree.sha && data.parents[0]?.sha === input.revision) return true;
    const concurrent = await openPull();
    if (concurrent) throw pending(concurrent);
    throw new ConsoleError(409, "Check the existing proposal branch before retrying.", "existingBranch", { branch });
  }
  let committed = false;
  try {
    await client.request("POST /repos/{owner}/{repo}/git/refs", {
      ...dest, ref: "refs/heads/" + branch, sha: input.revision,
    });
  } catch (error) {
    if (!(error instanceof Error && "status" in error && error.status === 422)) throw error;
    committed = await savedCommit();
  }
  if (!committed) {
    try {
      await client.graphql(
        "mutation Commit($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
        { input: {
          branch: { repositoryNameWithOwner: owner + "/" + repo, branchName: branch },
          expectedHeadOid: input.revision,
          message: { headline: input.title },
          fileChanges: input.source === null ? { deletions: [{ path }] } : { additions: [{ path, contents: base64(input.source) }] },
        } },
      );
    } catch (error) {
      if (!(await savedCommit())) throw error;
    }
  }
  await beforePull?.();
  try {
    const { data } = await client.request("POST /repos/{owner}/{repo}/pulls", {
      ...dest, base: defaultBranch, head: branch, title: input.title, body,
    });
    return data.number;
  } catch (error) {
    if (!(error instanceof Error && "status" in error && error.status === 422)) throw error;
    const concurrent = await openPull();
    if (concurrent) return concurrent;
    throw error;
  }
}

export async function fileAt(
  { client, owner, repo }: ReturnType<typeof repository>,
  path: string,
  ref: string,
) {
  const { data } = await client.request("GET /repos/{owner}/{repo}/contents/{path}", {
    owner,
    repo,
    path,
    ref,
  });
  if (Array.isArray(data) || data.type !== "file" || data.encoding !== "base64")
    throw new Error("Expected a repository file");
  return fileText(data.content);
}


export async function hostSourceAt(
  target: ReturnType<typeof repository>,
  host: string,
  ref: string,
) {
  try {
    return await fileAt(target, "config/" + host + ".cue", ref);
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 404) return undefined;
    throw error;
  }
}
