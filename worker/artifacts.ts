import { githubDenial } from "./github-diagnostics.ts";
import { ConsoleError } from "./console-error.ts";
import { strFromU8, unzipSync } from "fflate";
import type { repository } from "./github.ts";

type Repo = ReturnType<typeof repository>;

async function download(repo: Repo, path: string, token: string) {
  const response = await fetch(
    "https://api.github.com/repos/" + repo.owner + "/" + repo.repo + path,
    {
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "User-Agent": "Homelab console",
      },
      redirect: "manual",
    },
  );
  if (!response.ok && response.status !== 302) {
    throw githubDenial(response.status, response.headers, "", "actions=read") ??
      new ConsoleError(502, "The job log or artifact is unavailable.", "artifactUnavailable");
  }
  const location = response.headers.get("location");
  if (!location) return response;
  const url = new URL(location);
  if (url.protocol !== "https:") throw new Error("GitHub returned an invalid download URL");
  const downloaded = await fetch(url);
  if (!downloaded.ok) throw new Error("GitHub artifact download failed");
  return downloaded;
}

export async function readArtifact(
  repo: Repo,
  artifactId: number,
  filename: string,
  token: string,
): Promise<unknown> {
  const response = await download(repo, "/actions/artifacts/" + artifactId + "/zip", token);
  const zipped = new Uint8Array(await response.arrayBuffer());
  if (zipped.length > 131072) throw new Error("Unexpected result archive size");
  const files = unzipSync(zipped, {
    filter: (file) => file.name === filename && file.originalSize < 16384,
  });
  const result = files[filename];
  if (!result) throw new Error("GitHub result archive does not contain its report");
  return JSON.parse(strFromU8(result)) as unknown;
}

export async function readJobLog(repo: Repo, jobId: number, token: string, step?: number) {
  const path = "/actions/jobs/" + jobId + (step === undefined ? "" : "/steps/" + step) + "/logs";
  const response = await download(repo, path, token);
  if (!response.body) return "";
  const bytes = new Uint8Array(96 * 1024);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    while (offset < bytes.length) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, bytes.length - offset);
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
  } finally {
    await reader.cancel();
  }
  return new TextDecoder().decode(bytes.subarray(0, offset));
}
