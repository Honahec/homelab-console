import { Hono, type Context } from "hono";
import { z } from "zod";
import { readArtifact } from "./artifacts.ts";
import { ConsoleError } from "./console-error.ts";
import { defaultBranch, repository } from "./github.ts";
import { imageDigestPattern, latestImageReference, resolveLatestImage } from "./image-registry.ts";
import type { Environment } from "./session.ts";

export const imageRoutes = new Hono<Environment>();
const sourceSchema = z.string().max(262);
const workflow = "resolve-image.yml";

function ghcrUnavailable(error: unknown) {
  return error instanceof ConsoleError && error.code === "ghcrImageUnavailable";
}

async function resolveImage(source: string, c: Context<Environment>) {
  const { DOCKERHUB_USERNAME, DOCKERHUB_TOKEN, GHCR_USERNAME, GHCR_TOKEN } = c.env;
  try {
    return await resolveLatestImage(source, fetch, { username: DOCKERHUB_USERNAME, token: DOCKERHUB_TOKEN });
  } catch (error) {
    // A Worker secret is shared across projects. Only its owner can use it.
    if (!ghcrUnavailable(error) || !GHCR_TOKEN ||
        GHCR_USERNAME?.toLowerCase() !== c.get("session").login.toLowerCase()) throw error;
  }
  return resolveLatestImage(source, fetch, undefined, { username: GHCR_USERNAME, token: GHCR_TOKEN });
}

function unavailable() {
  return new ConsoleError(502, "Could not read the image digest from GitHub Actions.", "imageRegistryUnavailable");
}

function notFound(error: unknown) {
  return error instanceof Error && "status" in error && error.status === 404;
}

imageRoutes.get("/resolve", async (c) => {
  const source = sourceSchema.parse(c.req.query("source"));
  return c.json({ source: await resolveImage(source, c) });
});

imageRoutes.post("/resolve", async (c) => {
  const { source } = z.object({ source: sourceSchema }).parse(await c.req.json());
  try {
    return c.json({ source: await resolveImage(source, c) });
  } catch (error) {
    if (!ghcrUnavailable(error)) throw error;
  }

  const { client, owner, repo } = repository(c);
  const { data } = await client.request("POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches", {
    owner, repo, workflow_id: workflow, ref: defaultBranch, inputs: { source },
    headers: { "X-GitHub-Api-Version": "2026-03-10" },
  }).catch((error: unknown) => {
    if (!notFound(error)) throw error;
    throw new ConsoleError(409, "The image lookup workflow is unavailable.", "imageLookupWorkflowUnavailable");
  });
  const id = data?.workflow_run_id;
  if (!Number.isSafeInteger(id) || id < 1) throw unavailable();
  return c.json({ id }, 202);
});

imageRoutes.get("/resolve/:id", async (c) => {
  const run_id = z.coerce.number().int().positive().parse(c.req.param("id"));
  const source = sourceSchema.parse(c.req.query("source"));
  const { name, ghcr } = latestImageReference(source);
  if (!ghcr) throw new ConsoleError(400, "Choose a GHCR image.", "invalidFields");

  const target = repository(c);
  const { client, owner, repo } = target;
  const run = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
    owner, repo, run_id,
  }).then(({ data }) => data).catch((error: unknown) => {
    if (!notFound(error)) throw error;
    // A dispatched run may take a moment to become readable.
    return undefined;
  });
  if (!run) return c.json({ source: null }, 202);
  if (run.path !== ".github/workflows/" + workflow || run.head_branch !== defaultBranch || run.event !== "workflow_dispatch")
    throw new ConsoleError(404, "Choose an image lookup run.", "imageRegistryUnavailable");
  if (run.status !== "completed") return c.json({ source: null }, 202);
  if (run.conclusion === "failure")
    throw new ConsoleError(422, "The GHCR image or tag is unavailable.", "ghcrImageUnavailable");
  if (run.conclusion !== "success") throw unavailable();

  const artifactName = "image-resolution-" + (run.run_attempt ?? 1);
  const { data } = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts", {
    owner, repo, run_id, name: artifactName,
  });
  const artifact = data.artifacts.find((item) => item.name === artifactName && !item.expired);
  if (!artifact) throw unavailable();
  const report = await readArtifact(target, artifact.id, "image-resolution.json", c.get("session").token)
    .catch((error: unknown) => {
      if (error instanceof ConsoleError && error.code !== "artifactUnavailable") throw error;
      throw unavailable();
    });
  const result = z.object({ source: z.literal(source), digest: z.string().regex(imageDigestPattern) }).safeParse(report);
  if (!result.success) throw unavailable();
  return c.json({ source: name + "@" + result.data.digest });
});
