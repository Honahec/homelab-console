import { endpointPermission, githubDenial } from "./github-diagnostics.ts";
import { Octokit } from "@octokit/core";
import { paginateRest } from "@octokit/plugin-paginate-rest";
import type { Context } from "hono";
import type { Environment } from "./session.ts";

export const defaultBranch = "main";
export const revisionPattern = /^[a-f0-9]{40}$/;
export const hostPattern = /^(?=.{1,32}$)[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const branchPrefix = "console/";
export const protectedFiles = new Set(["schema.cue", "outputs.cue"]);
const GitHubClient = Octokit.plugin(paginateRest);

export function github(token: string) {
  const client = new GitHubClient({ auth: token, request: { fetch: globalThis.fetch.bind(globalThis) } });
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
  return new TextDecoder().decode(Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0)));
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
) {
  const branch = branchPrefix + input.host + "-" + crypto.randomUUID();
  await client.request("POST /repos/{owner}/{repo}/git/refs", {
    owner,
    repo,
    ref: "refs/heads/" + branch,
    sha: input.revision,
  });
  const path = "config/" + input.host + ".cue";
  await client.graphql(
    "mutation Commit($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
    {
      input: {
        branch: { repositoryNameWithOwner: owner + "/" + repo, branchName: branch },
        expectedHeadOid: input.revision,
        message: { headline: input.title },
        fileChanges:
          input.source === null
            ? { deletions: [{ path }] }
            : { additions: [{ path, contents: base64(input.source) }] },
      },
    },
  );
  const { data } = await client.request("POST /repos/{owner}/{repo}/pulls", {
    owner,
    repo,
    base: defaultBranch,
    head: branch,
    title: input.title,
    body: input.body ?? "Created from the Homelab deployment console.",
  });
  return data.number;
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
