import { ConsoleError } from "./console-error.ts";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  branchPrefix,
  defaultBranch,
  fileAt,
  fileText,
  github,
  hostPattern,
  hostSourceAt,
  mainRevision,
  openChange,
  protectedFiles,
  repository,
  revisionPattern,
} from "./github.ts";
import {
  bearerToken,
  clearSession,
  consumeOAuthState,
  createCliCode,
  createCliToken,
  createSession,
  ensureFreshSession,
  exchangeCliCode,
  oauthReady,
  readBearerSession,
  readSession,
  readProject,
  safeReturnPath,
  setOAuthState,
  sha256Base64Url,
} from "./session.ts";
import { diagnoseDeployment } from "./deployment-diagnostics.ts";
import { readArtifact, readDeploymentLog } from "./artifacts.ts";
import { serverRoutes } from "./servers.ts";
import type { Environment } from "./session.ts";

import { imageRoutes } from "./images.ts";
import { projectRoutes, requireProject } from "./projects.ts";
import { openProjectCache } from "./project-cache.ts";
import { HTTPException } from "hono/http-exception";

import { starterStatus, syncStarter } from "./starter-update.ts";
import { checkUpdates, applyUpdate } from "./updates.ts";

import { listOperations, operationTrace } from "./observability.ts";
import { recordOperation } from "./operation-log.ts";
import { hostEnrollment, withHostEnrollment } from "../shared/host-enrollment.ts";
import type { DeploymentOutcome } from "../shared/deployment-log.ts";

const app = new Hono<Environment>();
const tokenSchema = z.object({
  access_token: z.string(),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().optional(),
  refresh_token_expires_in: z.number().int().positive().optional(),
});
const numberSchema = z.coerce.number().int().positive();
const revisionSchema = z.string().regex(revisionPattern);

app.use("/api/*", recordOperation);

app.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const hasBearer = Boolean(bearerToken(c));
  const isCliTokenExchange = c.req.method === "POST" && c.req.path === "/api/auth/cli/token";
  if (
    !hasBearer &&
    !isCliTokenExchange &&
    c.req.method !== "GET" &&
    c.req.method !== "HEAD" &&
    c.req.header("Origin") !== new URL(c.req.url).origin
  ) {
    return c.json({ error: "Request origin does not match the console", code: "originMismatch" }, 403);
  }
  await next();
});

app.get("/api/console/update", checkUpdates);

app.get("/api/session", async (c) => {
  const hasBearer = Boolean(bearerToken(c));
  const rawSession = hasBearer ? await readBearerSession(c) : await readSession(c);
  const authMode = hasBearer ? "bearer" : "cookie";
  const fresh = rawSession ? await ensureFreshSession(c, rawSession, authMode) : undefined;
  const session = fresh?.session;
  if (session) {
    c.set("session", session);
    c.set("authMode", authMode);
  }
  return c.json({
    login: session?.login ?? null,
    configured: oauthReady(c.env),
    project: !hasBearer && session ? (await readProject(c, session.login)) ?? null : null,
    ...(session ? { authMode } : {}),
    ...(session?.exp ? { expiresAt: new Date(session.exp * 1000).toISOString() } : {}),
    ...(session?.accessExp ? { accessExpiresAt: new Date(session.accessExp * 1000).toISOString() } : {}),
  });
});

app.get("/api/auth/login", async (c) => {
  if (!oauthReady(c.env)) return c.json({ error: "GitHub OAuth is not configured", code: "oauthUnconfigured" }, 503);
  const state = crypto.randomUUID();
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const challenge = await sha256Base64Url(verifier);
  await setOAuthState(c, state, verifier, c.req.query("return_to"));
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: c.env.GITHUB_CLIENT_ID!,
    redirect_uri: new URL("/api/auth/callback", c.req.url).href,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return c.redirect(url.href);
});

app.get("/api/auth/callback", async (c) => {
  const oauth = await consumeOAuthState(c);
  const code = c.req.query("code");
  if (!oauth || !code || oauth.state !== c.req.query("state") || !oauthReady(c.env)) {
    return c.redirect("/?auth=expired");
  }
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: c.env.GITHUB_CLIENT_ID!,
      client_secret: c.env.GITHUB_CLIENT_SECRET!,
      redirect_uri: new URL("/api/auth/callback", c.req.url).href,
      code_verifier: oauth.verifier,
      code,
    }),
  });
  const token = tokenSchema.safeParse(await response.json());
  if (!response.ok || !token.success) return c.redirect("/?auth=denied");
  const client = github(token.data.access_token);
  const { data: user } = await client.request("GET /user");
  const now = Math.floor(Date.now() / 1000);
  const outerLifetime = token.data.refresh_token
    ? (token.data.refresh_token_expires_in ?? 180 * 24 * 60 * 60)
    : token.data.expires_in;
  const createdSession = {
    token: token.data.access_token,
    login: user.login,
    accessExp: now + token.data.expires_in,
    refreshToken: token.data.refresh_token,
  };
  c.set("session", createdSession);
  await createSession(c, createdSession, outerLifetime);
  return c.redirect(safeReturnPath(oauth.returnTo) ?? "/");
});

app.post(
  "/api/auth/cli/token",
  bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => c.json({ error: "Authorization request is too large", code: "changeTooLarge" }, 413),
  }),
  async (c) => {
    const input = z
      .object({
        code: z.string().min(20).max(4096),
        codeVerifier: z.string().min(43).max(128).regex(/^[A-Za-z0-9._~-]+$/),
        state: z.string().min(16).max(128).regex(/^[A-Za-z0-9._-]+$/),
      })
      .parse(await c.req.json());
    const issued = await exchangeCliCode(c.env, input.code, input.codeVerifier, input.state);
    if (!issued) {
      return c.json(
        { error: "CLI authorization code is invalid or expired. Start login again.", code: "invalidCliCode" },
        401,
      );
    }
    return c.json(issued);
  },
);

app.post("/api/auth/logout", async (c) => {
  const session = await readSession(c);
  if (session) c.set("session", session);
  clearSession(c);
  return c.json({ ok: true });
});

app.use("/api/*", async (c, next) => {
  const hasBearer = Boolean(bearerToken(c));
  if (hasBearer) {
    const rawSession = await readBearerSession(c);
    const fresh = rawSession ? await ensureFreshSession(c, rawSession, "bearer") : undefined;
    if (!fresh) {
      return c.json({ error: "The CLI session expired. Run `homelab auth login` again.", code: "sessionExpired" }, 401);
    }
    c.set("session", fresh.session);
    c.set("authMode", "bearer");
    await next();
    return;
  }
  const rawSession = await readSession(c);
  const fresh = rawSession ? await ensureFreshSession(c, rawSession, "cookie") : undefined;
  if (!fresh) return c.json({ error: "Sign in with GitHub to continue", code: "signInRequired" }, 401);
  c.set("session", fresh.session);
  c.set("authMode", "cookie");
  await next();
});

app.use(
  "/api/*",
  bodyLimit({
    maxSize: 512 * 1024,
    onError: (c) => c.json({ error: "The proposed change is too large", code: "changeTooLarge" }, 413),
  }),
);

app.post("/api/auth/cli/refresh", async (c) => {
  if (c.get("authMode") !== "bearer") {
    return c.json({ error: "Refresh requires a CLI Bearer session.", code: "bearerSessionRequired" }, 403);
  }
  const current = c.get("session");
  const now = Math.floor(Date.now() / 1000);
  const fresh = await ensureFreshSession(c, current, "bearer", true);
  if (!fresh) {
    return c.json({ error: "The CLI session could not be refreshed. Run `homelab auth login` again.", code: "sessionExpired" }, 401);
  }
  const lifetime = fresh.session.exp ? Math.max(60, fresh.session.exp - now) : 28_800;
  const issued = fresh.refreshedToken
    ? {
        token: fresh.refreshedToken,
        login: fresh.session.login,
        expiresAt: fresh.expiresAt!,
        ...(fresh.session.accessExp ? { accessExpiresAt: new Date(fresh.session.accessExp * 1000).toISOString() } : {}),
      }
    : await createCliToken(c.env, fresh.session, lifetime);
  return c.json({ ...issued, refreshed: Boolean(fresh.refreshedToken) });
});

app.post("/api/auth/cli/approve", async (c) => {
  if (c.get("authMode") !== "cookie") {
    return c.json({ error: "Approve CLI login from a signed-in browser session.", code: "browserSessionRequired" }, 403);
  }
  const input = z
    .object({
      codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      state: z.string().min(16).max(128).regex(/^[A-Za-z0-9._-]+$/),
    })
    .parse(await c.req.json());
  const session = c.get("session");
  const code = await createCliCode(c.env, session, input.codeChallenge, input.state);
  return c.json({ code, login: session.login });
});

app.post("/api/console/update", applyUpdate);
app.route("/api/projects", projectRoutes);
app.use("/api/*", requireProject);
app.get("/api/operations", listOperations);
app.get("/api/operations/:requestId/trace", operationTrace);
app.get("/api/project/starter-update", starterStatus);
app.post("/api/project/starter-update", syncStarter);

app.route("/api/images", imageRoutes);

app.get("/api/config", async (c) => {
  const { owner, repo, client } = repository(c);
  // Read the current ref with the caller's Contents permission before using its snapshot.
  const currentRevision = await mainRevision(client, owner, repo);
  const requested = c.req.query("revision");
  const revision = requested ? revisionSchema.parse(requested) : currentRevision;
  const cache = await openProjectCache(c);
  const key = "config/" + revision;
  const headers = { "Content-Type": "application/json" };
  const cached = await cache?.match(key);
  if (cached?.body) return c.body(cached.body, { headers });

  const { data } = await client.request("GET /repos/{owner}/{repo}/contents/{path}", {
    owner,
    repo,
    path: "config",
    ref: revision,
  });
  if (!Array.isArray(data)) throw new Error("GitHub config directory is unavailable");
  const paths = [
    "cue.mod/module.cue",
    ...(data.some(file => file.name === "00-package.cue") ? ["homelab-schema.cue", "homelab-outputs.cue"] : []),
    ...data
      .filter((file) => file.type === "file" && file.name.endsWith(".cue"))
      .map((file) => file.path),
  ];
  const files = await Promise.all(
    paths.map(async (path) => {
      const { data: file } = await client.request("GET /repos/{owner}/{repo}/contents/{path}", {
        owner,
        repo,
        path,
        ref: revision,
      });
      if (Array.isArray(file) || file.type !== "file" || file.encoding !== "base64") {
        throw new Error("GitHub returned an unsupported configuration file");
      }
      return [path, fileText(file.content)] as const;
    }),
  );
  const snapshot = JSON.stringify({ revision, files: Object.fromEntries(files) });
  await cache?.put(key, snapshot, 900);
  return c.body(snapshot, { headers });
});

app.get("/api/changes", async (c) => {
  const { owner, repo, client } = repository(c);
  const { data } = await client.request("GET /repos/{owner}/{repo}/pulls", {
    owner,
    repo,
    base: defaultBranch,
    state: "all",
    per_page: 60,
  });
  const pulls = data.filter(
    (pull) =>
      pull.head.repo?.full_name.toLowerCase() === (owner + "/" + repo).toLowerCase() &&
      pull.head.ref.startsWith(branchPrefix),
  );
  return c.json({
    changes: pulls.map(({ number, title, state, draft, merged_at, updated_at, head }) => ({
      head: head.sha,
      number,
      title,
      state,
      draft: draft ?? false,
      merged: Boolean(merged_at),
      updatedAt: updated_at,
    })),
  });
});

app.post("/api/changes", async (c) => {
  const input = z
    .object({
      revision: revisionSchema,
      host: z.string().regex(hostPattern),
      title: z.string().trim().min(1).max(120),
      source: z.string().min(1).max(240_000),
    })
    .parse(await c.req.json());
  c.set("hostTarget", input.host);
  const file = input.host + ".cue";
  if (protectedFiles.has(file)) return c.json({ error: "Choose a host file", code: "chooseHostFile" }, 400);
  const target = repository(c);
  if ((await mainRevision(target.client, target.owner, target.repo)) !== input.revision) {
    return c.json({ error: "main changed. Reload the configuration before submitting.", code: "staleSubmission" }, 409);
  }
  const current = await hostSourceAt(target, input.host, input.revision);
  const enrollment = current === undefined ? input.revision : hostEnrollment(current);
  const source = withHostEnrollment(input.source, enrollment);
  return c.json({ number: await openChange(target, { ...input, source }) }, 201);
});

const queuedChange = z.object({ number: z.number().int().positive(), head: revisionSchema });

async function queueChanges(
  { owner, repo, client }: ReturnType<typeof repository>,
  changes: z.infer<typeof queuedChange>[],
) {
  try {
    const { data } = await client.request("POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches", {
      owner, repo, workflow_id: "deploy.yml", ref: defaultBranch,
      inputs: { changes: JSON.stringify(changes) },
      headers: { "X-GitHub-Api-Version": "2026-03-10" },
    });
    return { id: data.workflow_run_id };
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 422 && /unexpected inputs/i.test(error.message))
      throw new ConsoleError(409, "Update the private deployment workflow to queue changes.", "batchUpdateRequired");
    throw error;
  }
}

app.post("/api/changes/queue", async (c) => {
  const changes = z.array(queuedChange)
    .min(1).max(60).refine(items => new Set(items.map(item => item.number)).size === items.length)
    .parse(await c.req.json());
  return c.json(await queueChanges(repository(c), changes), 202);
});

app.get("/api/changes/:number", async (c) => {
  const pullNumber = numberSchema.parse(c.req.param("number"));
  const { owner, repo, client } = repository(c);
  const { data: pull } = await client.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
    owner,
    repo,
    pull_number: pullNumber,
  });
  const [checks, files, reviews] = await Promise.all([
    client.request("GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs", {
      owner,
      repo,
      workflow_id: "validate.yml",
      head_sha: pull.head.sha,
      event: "pull_request",
      per_page: 10,
    }),
    client.request("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", {
      owner,
      repo,
      pull_number: pullNumber,
      per_page: 100,
    }),
    client.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews", {
      owner,
      repo,
      pull_number: pullNumber,
      per_page: 100,
    }),
  ]);
  return c.json({
    number: pull.number,
    title: pull.title,
    state: pull.state,
    draft: pull.draft ?? false,
    merged: pull.merged,
    head: pull.head.sha,
    canApprove:
      pull.state === "open" &&
      !pull.draft &&
      pull.user?.login.toLowerCase() !== c.get("session").login.toLowerCase(),
    check: checks.data.workflow_runs[0]?.conclusion ?? checks.data.workflow_runs[0]?.status ?? null,
    files: files.data.map(({ filename, patch }) => ({ filename, patch: patch ?? "" })),
    reviews: reviews
      .filter((review) => review.submitted_at)
      .reverse()
      .map((review) => ({
        id: review.id,
        reviewer: review.user?.login ?? "ghost",
        state: review.state,
        body: review.body ?? "",
        revision: review.commit_id,
        submittedAt: review.submitted_at,
      })),
  });
});

app.post("/api/changes/:number/rollback", async (c) => {
  const pullNumber = numberSchema.parse(c.req.param("number"));
  const target = repository(c);
  const { client, owner, repo } = target;
  const { revision } = z.object({ revision: revisionSchema }).parse(await c.req.json());
  const { data: pull } = await client.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
    owner,
    repo,
    pull_number: pullNumber,
  });
  if (
    !pull.merged ||
    !pull.merge_commit_sha ||
    !pull.head.ref.startsWith(branchPrefix) ||
    pull.base.ref !== defaultBranch ||
    pull.head.repo?.full_name.toLowerCase() !== (owner + "/" + repo).toLowerCase() ||
    (await mainRevision(client, owner, repo)) !== revision
  ) {
    return c.json(
      { error: "Only merged console changes at the current revision can be rolled back", code: "rollbackUnavailable" },
      409,
    );
  }
  const { data: commit } = await client.request(
    "GET /repos/{owner}/{repo}/git/commits/{commit_sha}",
    {
      owner,
      repo,
      commit_sha: pull.merge_commit_sha,
    },
  );
  const { data: files } = await client.request(
    "GET /repos/{owner}/{repo}/pulls/{pull_number}/files",
    {
      owner,
      repo,
      pull_number: pullNumber,
    },
  );
  const file = files[0];
  const host = file?.filename.match(/^config\/([^/]+)\.cue$/)?.[1];
  if (
    files.length !== 1 ||
    !host ||
    !hostPattern.test(host) ||
    file.status !== "modified" ||
    protectedFiles.has(host + ".cue") ||
    !commit.parents[0]
  ) {
    return c.json({ error: "Roll back host configuration edits from this screen", code: "rollbackHostOnly" }, 409);
  }
  const [before, applied, current] = await Promise.all([
    fileAt(target, file.filename, commit.parents[0].sha),
    fileAt(target, file.filename, pull.merge_commit_sha),
    fileAt(target, file.filename, revision),
  ]);
  if (applied !== current)
    return c.json(
      { error: "This host changed after the original merge. Review a manual CUE change.", code: "rollbackConflict" },
      409,
    );
  const number = await openChange(target, {
    revision,
    host,
    title: "revert: console change #" + pullNumber,
    source: before,
  });
  return c.json({ number }, 201);
});

app.post("/api/changes/:number/:operation", async (c) => {
  const pullNumber = numberSchema.parse(c.req.param("number"));
  const operation = z.enum(["approve", "merge", "cancel"]).parse(c.req.param("operation"));
  const { head } = z.object({ head: revisionSchema }).parse(await c.req.json());
  const { owner, repo, client } = repository(c);
  const { data: pull } = await client.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
    owner,
    repo,
    pull_number: pullNumber,
  });
  if (
    pull.head.sha !== head ||
    pull.base.ref !== defaultBranch ||
    !pull.head.ref.startsWith(branchPrefix) ||
    pull.head.repo?.full_name.toLowerCase() !== (owner + "/" + repo).toLowerCase()
  ) {
    return c.json({ error: "The change was updated. Reload it before continuing.", code: "staleChange" }, 409);
  }
  if (operation === "cancel") {
    if (pull.merged) return c.json({ error: "这项变更已经合并。", code: "alreadyMerged" }, 409);
    if (pull.state === "closed") return c.json({ ok: true });

    const { data: updated } = await client.request("PATCH /repos/{owner}/{repo}/pulls/{pull_number}", {
      owner,
      repo,
      pull_number: pullNumber,
      state: "closed",
    });
    if (updated.merged) return c.json({ error: "这项变更已经合并。", code: "alreadyMerged" }, 409);
    if (updated.state !== "closed") return c.json({ error: "GitHub 未确认关闭此变更。", code: "closeUnconfirmed" }, 502);
    return c.json({ ok: true });
  }
  if (operation === "approve") {
    await client.request("POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews", {
      owner,
      repo,
      pull_number: pullNumber,
      commit_id: head,
      event: "APPROVE",
    });
    return c.json({ ok: true });
  }
  if (pull.state !== "open" || pull.draft || pull.mergeable === false)
    return c.json({ error: "Review the pull request before merging.", code: "mergeUnavailable" }, 409);
  return c.json(await queueChanges({ owner, repo, client }, [{ number: pullNumber, head }]), 202);
});

type DeploymentPull = {
  number: number;
  title: string;
  consoleChange: boolean;
};

function deploymentSource(
  run: { event: string; head_commit: { message: string } | null; display_title: string },
  pull?: DeploymentPull,
) {
  const manual = run.event === "workflow_dispatch";
  if (manual) {
    const title = run.display_title;
    if (title === "Merge and deploy console changes") return { title, manual, batch: true };
    if (title === "Redeploy all active hosts") return { title, manual, host: null };
    const prefix = "Redeploy host ";
    if (title?.startsWith(prefix)) {
      const host = title.slice(prefix.length);
      if (hostPattern.test(host)) return { title, manual, host };
    }
    return { title: "Manual deployment", manual };
  }
  if (pull) {
    return {
      title: pull.title,
      manual,
      pull: pull.number,
      consoleChange: pull.consoleChange,
    };
  }
  const [subject, ...body] = run.head_commit?.message.trim().split(/\r?\n/) ?? [];
  const merge = subject?.match(/^Merge pull request #(\d+) from /);
  const title =
    (merge ? body.find((line) => line.trim())?.trim() : subject) || run.display_title || "部署";
  return { title, manual, pull: merge ? Number(merge[1]) : undefined };
}

async function deploymentPulls({ owner, repo, client }: ReturnType<typeof repository>) {
  const data = await client.graphql<{
    repository: { pullRequests: { nodes: ({
      number: number;
      title: string;
      headRefName: string;
      isCrossRepository: boolean;
      mergeCommit: { oid: string } | null;
    } | null)[] | null } } | null;
  }>(`
    query DeploymentPulls($owner: String!, $repo: String!, $base: String!) {
      repository(owner: $owner, name: $repo) {
        pullRequests(
          baseRefName: $base, states: [MERGED], first: 100,
          orderBy: {field: UPDATED_AT, direction: DESC}
        ) {
          nodes { number title headRefName isCrossRepository mergeCommit { oid } }
        }
      }
    }
  `, { owner, repo, base: defaultBranch }).catch(() => undefined);
  const byRevision = new Map<string, DeploymentPull>();
  for (const pull of data?.repository?.pullRequests.nodes ?? []) {
    if (!pull?.mergeCommit) continue;
    byRevision.set(pull.mergeCommit.oid, {
      number: pull.number,
      title: pull.title,
      consoleChange: !pull.isCrossRepository && pull.headRefName.startsWith(branchPrefix),
    });
  }
  return byRevision;
}

const outcomeArtifacts = new Map<string, DeploymentOutcome>([
  ["deployment-outcome-verified", "verified"],
  ["deployment-outcome-missing_env", "missing_env"],
  ["deployment-outcome-partial", "partial"],
  ["superseded-deployment", "superseded"],
  ["deployment-outcome-superseded", "superseded"],
  ["deployment-outcome-no_targets", "no_targets"],
]);

type DeploymentMarker = { name: string; created_at?: string | null };
type DeploymentMarkerSnapshot = {
  readAt: number;
  markers: (DeploymentMarker & { runId: string })[];
};
type ProjectCache = Awaited<ReturnType<typeof openProjectCache>>;

function deploymentRuns({ owner, repo, client }: ReturnType<typeof repository>, page: number) {
  return client.request("GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs", {
    owner,
    repo,
    workflow_id: "deploy.yml",
    branch: defaultBranch,
    per_page: 30,
    page,
    exclude_pull_requests: true,
  });
}

async function deploymentMarkers(
  { owner, repo, client }: ReturnType<typeof repository>,
  cache: ProjectCache,
  runs: ReturnType<typeof deploymentRuns>,
) {
  const key = "deployment-markers";
  const cached = await cache?.match(key);
  const snapshot = await cached?.json<DeploymentMarkerSnapshot>().catch(() => undefined);
  if (snapshot) {
    // Check Actions access and refresh when a successful run may have published a new marker.
    const { data } = await runs;
    const needsRefresh = data.workflow_runs.some(run =>
      run.status === "completed" && run.conclusion === "success" &&
      Date.parse(run.updated_at) >= snapshot.readAt,
    );
    if (!needsRefresh) return snapshot.markers;
  }

  // GitHub's run timestamps have second precision.
  const readAt = Math.floor(Date.now() / 1000) * 1000;
  const lists = await Promise.all([...outcomeArtifacts.keys()].map(name =>
    client.request("GET /repos/{owner}/{repo}/actions/artifacts", {
      owner, repo, name, per_page: 100,
    }).then(({ data }) => data.artifacts, () => undefined),
  ));
  const markers = lists.flatMap(list => (list ?? []).flatMap(artifact => {
    const id = artifact.workflow_run?.id;
    return id == null ? [] : [{ runId: String(id), name: artifact.name, created_at: artifact.created_at }];
  }));
  if (lists.every(list => list !== undefined))
    await cache?.put(key, JSON.stringify({ readAt, markers }), 25);
  return markers;
}

type DeploymentRunConclusion = {
  conclusion: string | null;
  run_attempt?: number;
  run_started_at?: string | null;
  created_at: string;
};

function deploymentOutcome(
  run: DeploymentRunConclusion,
  markers: DeploymentMarker[],
  states?: string[],
  expected?: number,
): DeploymentOutcome | undefined {
  if (run.conclusion === "cancelled") return;
  const complete = Boolean(states?.length && states.length === expected);
  if (complete && states?.every(state => state === "verified")) return "verified";
  if (complete && states?.every(state => state === "missing_env")) return "missing_env";
  if (complete && states?.every(state => state === "superseded")) return "superseded";
  if (states?.includes("verified") && !states.every(state => state === "verified")) return "partial";
  if (run.conclusion !== "success") return;
  const started = Date.parse(run.run_started_at || run.created_at);
  const latest = markers
    .filter(marker => outcomeArtifacts.has(marker.name) && Date.parse(marker.created_at ?? "") >= started)
    .sort((a, b) => Date.parse(b.created_at ?? "") - Date.parse(a.created_at ?? ""))[0];
  if (latest) return outcomeArtifacts.get(latest.name);
  return "workflow_complete";
}

function deploymentOutcomeFromJobs(run: DeploymentRunConclusion, jobs: DeploymentJob[]) {
  const started = Date.parse(run.run_started_at || run.created_at);
  const hosts = jobs.filter(job => job.name?.startsWith("Deploy "));
  const states: string[] = [];
  for (const job of hosts) {
    const currentAttempt = job.run_attempt === undefined
      ? Date.parse(job.started_at ?? "") >= started
      : job.run_attempt === (run.run_attempt ?? 1);
    if (job.conclusion !== "success" || !currentAttempt) return;
    const completedSteps = job.steps?.filter(step => step.conclusion === "success") ?? [];
    if (completedSteps.some(step => step.name === "Deploy exact revision")) states.push("verified");
    else if (completedSteps.some(step => step.name === "Deployment pending environment configuration")) states.push("missing_env");
    else return;
  }
  return deploymentOutcome(run, [], states, hosts.length);
}

async function historyOutcomeFromJobs(
  { client, owner, repo }: ReturnType<typeof repository>,
  run: DeploymentRunConclusion & { id: number | bigint },
  cache: ProjectCache,
): Promise<DeploymentOutcome> {
  const key = "deployment-job-outcome/" + run.id + "/" + (run.run_attempt ?? 1);
  const cached = await cache?.match(key);
  const saved = await cached?.text().catch(() => undefined);
  if (saved) return saved as DeploymentOutcome;
  const response = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs", {
    owner, repo, run_id: Number(run.id), filter: "latest", per_page: 100,
  }).catch(() => undefined);
  const outcome = response && !response.headers.link?.includes('rel="next"')
    ? deploymentOutcomeFromJobs(run, response.data.jobs)
    : undefined;
  if (outcome && outcome !== "workflow_complete") await cache?.put(key, outcome, 300);
  return outcome ?? "workflow_complete";
}

app.get("/api/deployments", async (c) => {
  const page = numberSchema.parse(c.req.query("page") ?? 1);
  const target = repository(c);
  const cache = await openProjectCache(c);
  const runsRequest = deploymentRuns(target, page);
  const [runs, byRevision, markers] = await Promise.all([
    runsRequest,
    deploymentPulls(target),
    deploymentMarkers(target, cache, runsRequest),
  ]);
  const byRun = new Map<string, DeploymentMarker[]>();
  for (const artifact of markers) {
    const group = byRun.get(artifact.runId);
    if (group) group.push(artifact);
    else byRun.set(artifact.runId, [artifact]);
  }
  const history = await Promise.all(runs.data.workflow_runs.map(async (run) => {
    let outcome = run.status === "completed" ? deploymentOutcome(run, byRun.get(String(run.id)) ?? []) : undefined;
    if (outcome === "workflow_complete") outcome = await historyOutcomeFromJobs(target, run, cache);
    return {
      id: run.id,
      revision: run.head_sha,
      status: run.status,
      conclusion: run.conclusion,
      outcome,
      createdAt: run.created_at,
      attempt: run.run_attempt,
      source: deploymentSource(run, byRevision.get(run.head_sha)),
    };
  }));
  return c.json({
    hasNextPage: runs.headers.link?.includes('rel="next"') ?? false,
    runs: history,
  });
});

app.post("/api/deployments", async (c) => {
  const { host, revision } = z
    .object({ host: z.string().regex(hostPattern), revision: revisionSchema })
    .parse(await c.req.json());
  c.set("hostTarget", host);
  const { owner, repo, client } = repository(c);
  if ((await mainRevision(client, owner, repo)) !== revision) {
    return c.json({ error: "main changed. Reload before deploying.", code: "staleDeployment" }, 409);
  }
  const { data } = await client.request(
    "POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches",
    {
      owner,
      repo,
      workflow_id: "deploy.yml",
      ref: defaultBranch,
      inputs: { host, revision },
      headers: { "X-GitHub-Api-Version": "2026-03-10" },
    },
  );
  return c.json({ id: data.workflow_run_id }, 202);
});

const deployResult = z.object({
  host: z.string().regex(hostPattern),
  revision: revisionSchema,
  state: z.enum(["failed", "missing_env", "verified", "superseded"]),
  observedAt: z.string(),
  environmentFiles: z.array(z.string().regex(/^[A-Za-z0-9._-]+\.env$/)).default([]),
  previousRevision: revisionSchema.optional(),
  managed: z.boolean().optional(),
});

async function deploymentRun({ owner, repo, client }: ReturnType<typeof repository>, run_id: number) {
  const { data: run } = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
    owner,
    repo,
    run_id,
  }).catch((error: unknown) => {
    if (error instanceof Error && "status" in error && error.status === 404)
      throw new ConsoleError(404, "暂时未找到此运行。", "runNotFound");
    throw error;
  });
  if (run.path !== ".github/workflows/deploy.yml")
    throw new ConsoleError(400, "Choose a deployment run", "chooseRun");
  return run;
}

app.post("/api/deployments/:id/cancel", async (c) => {
  const run_id = numberSchema.parse(c.req.param("id"));
  const { attempt } = z.object({ attempt: z.number().int().positive() }).parse(await c.req.json());
  const target = repository(c);
  const run = await deploymentRun(target, run_id);
  if (run.head_branch !== defaultBranch || attempt !== (run.run_attempt ?? 1))
    throw new ConsoleError(409, "Choose the current deployment attempt on main.", "chooseCurrentDeployment");
  if (run.status === "completed")
    throw new ConsoleError(409, "This deployment has already finished.", "deploymentFinished");

  const { owner, repo, client } = target;
  await client.request("POST /repos/{owner}/{repo}/actions/runs/{run_id}/cancel", {
    owner, repo, run_id,
  }).catch((error: unknown) => {
    if (error instanceof Error && "status" in error && error.status === 409)
      throw new ConsoleError(409, "GitHub declined the cancellation request.", "cancelDeploymentRejected");
    throw error;
  });
  return c.json({ id: run_id }, 202);
});

interface DeploymentJob {
  id: number | bigint;
  name?: string;
  run_attempt?: number;
  started_at?: string | null;
  conclusion: string | null;
  steps?: { name: string; number: number; conclusion: string | null; started_at?: string | null; completed_at?: string | null }[];
}

function failedStep(job: DeploymentJob) {
  return job.steps?.find(step => step.conclusion === "failure" || step.conclusion === "timed_out");
}

async function jobOutput(target: ReturnType<typeof repository>, job: DeploymentJob, token: string, preferStep: boolean) {
  const step = failedStep(job);
  const read = (number?: number) => readDeploymentLog(target, Number(job.id), token, number);
  const output = preferStep && step
    ? await read(step.number).catch(() => read())
    : await read();
  let excerpt = output.log;
  if (step && !output.stepOnly) {
    // Whole-job fallback may include errors from a recovered step or cleanup.
    const start = Date.parse(step.started_at ?? "");
    const end = Date.parse(step.completed_at ?? "") + 1000;
    excerpt = excerpt.split("\n").filter(line => {
      const time = Date.parse(line.split(" ", 1)[0]);
      return time >= start && time < end;
    }).join("\n");
  }
  const conclusion = step?.conclusion === "timed_out" ? "timed_out" : job.conclusion;
  return { ...output, ...diagnoseDeployment(excerpt, conclusion) };
}

app.get("/api/deployments/:id", async (c) => {
  const run_id = numberSchema.parse(c.req.param("id"));
  const target = repository(c);
  const { owner, repo, client } = target;
  const run = await deploymentRun(target, run_id);
  const attempt = run.run_attempt ?? 1;
  const ignorePending404 = <T>(fallback: T) => (error: unknown): T => {
    if (run.status !== "completed" && error instanceof Error && "status" in error && error.status === 404) {
      return fallback;
    }
    throw error;
  };
  const [jobs, artifacts, pulls] = await Promise.all([
    client
      .paginate("GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs", { owner, repo, run_id, per_page: 100 })
      .catch(ignorePending404([])),
    client
      .paginate("GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts", {
        owner,
        repo,
        run_id,
        per_page: 100,
      })
      .catch(ignorePending404([])),
    run.event === "workflow_dispatch" ? [] : client
      .request("GET /repos/{owner}/{repo}/commits/{commit_sha}/pulls", {
        owner,
        repo,
        commit_sha: run.head_sha,
      })
      .then(({ data }) => data, () => []),
  ]);
  const firstFailed = jobs.find(job => job.conclusion === "failure" || job.conclusion === "timed_out");
  const previewRequest = run.status === "completed" && firstFailed
    ? jobOutput(target, firstFailed, c.get("session").token, true).catch(() => undefined)
    : undefined;
  const reportCache = run.status === "completed" ? await openProjectCache(c) : undefined;
  const reports = await Promise.allSettled(
    artifacts
      .filter(
        (entry) =>
          entry.name.startsWith("deployment-") &&
          entry.name.endsWith("-" + attempt) &&
          !entry.expired,
      )
      .map(async (entry) => {
        // The current artifact list confirms Actions access and that this report is still available.
        const key = "deployment-report/" + run_id + "/" + attempt + "/" + entry.id;
        const cached = await reportCache?.match(key);
        const saved = await cached?.json<unknown>().then(
          data => deployResult.safeParse(data).data, () => undefined,
        );
        if (saved) return saved;

        const report = deployResult.parse(
          await readArtifact(target, entry.id, "deployment-result.json", c.get("session").token),
        );
        await reportCache?.put(key, JSON.stringify(report), 300);
        return report;
      }),
  );
  const preview = await previewRequest;
  if (run.conclusion === "failure" || run.conclusion === "timed_out") {
    const timedOut = run.conclusion === "timed_out" || firstFailed?.conclusion === "timed_out";
    c.set("diagnosis", preview?.reason ?? (timedOut ? "deploymentTimeout" : "deploymentFailed"));
  }
  const results = reports.flatMap(report => report.status === "fulfilled" ? [report.value] : []);
  const unreadable = reports.find(report => report.status === "rejected");
  if (unreadable?.reason?.status === 401) throw unreadable.reason;
  const reportError = unreadable && (unreadable.reason instanceof ConsoleError
    ? { code: unreadable.reason.code, values: unreadable.reason.values }
    : { code: "artifactUnavailable" });
  const pull = pulls.find(
    (pull) => pull.merged_at && pull.base.ref === defaultBranch && pull.merge_commit_sha === run.head_sha,
  );
  const source = deploymentSource(run, pull && {
    number: pull.number,
    title: pull.title,
    consoleChange:
      pull.head.ref.startsWith(branchPrefix) &&
      pull.head.repo?.full_name.toLowerCase() === pull.base.repo.full_name.toLowerCase(),
  });
  const activeJob = source.batch && jobs.find(job => job.status === "in_progress");
  const batchPhase = activeJob && (activeJob.name === "validate"
    ? (activeJob.steps?.some(step => step.name === "Wait for queued PRs and combine changes" && step.conclusion === "success")
      ? "validatingBatch" : "waitingChecks")
    : activeJob.name === "Merge validated batch into main" ? "publishingBatch" : "deployingBatch");
  let outcome = run.status === "completed" ? deploymentOutcome(
    run, artifacts.filter(artifact => !artifact.expired), results.map(result => result.state), jobs.filter(job => job.name?.startsWith("Deploy ")).length,
  ) : undefined;
  if (outcome === "workflow_complete") outcome = deploymentOutcomeFromJobs(run, jobs) ?? outcome;
  return c.json({
    outcome,
    attempt,
    conclusion: run.conclusion,
    canCancel: run.head_branch === defaultBranch && run.status !== "completed",
    status: run.status,
    revision: results[0]?.revision ?? run.head_sha,
    source, batchPhase: batchPhase || undefined,
    results, reportError,
    preview: preview && { job: firstFailed?.id, ...preview },
    jobs: jobs.map(job => ({
      failedStep: failedStep(job)?.name,
      id: job.id,
      name: job.name,
      status: job.status,
      conclusion: job.conclusion,
      url: job.html_url,
    })),
  });
});

app.get("/api/deployments/:id/log/:job", async (c) => {
  const run_id = numberSchema.parse(c.req.param("id"));
  const job_id = numberSchema.parse(c.req.param("job"));
  const target = repository(c);
  const { owner, repo, client } = target;
  const [{ data: run }, { data: job }] = await Promise.all([
    client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", { owner, repo, run_id }),
    client.request("GET /repos/{owner}/{repo}/actions/jobs/{job_id}", { owner, repo, job_id }),
  ]);
  if (run.path !== ".github/workflows/deploy.yml" || job.run_id !== run_id) {
    return c.json({ error: "Choose a job in this deployment", code: "chooseJob" }, 400);
  }
  const output = await jobOutput(target, job, c.get("session").token, c.req.query("scope") === "step");
  if (output.reason) c.set("diagnosis", output.reason);
  return c.json(output);
});

app.route("/api/hosts", serverRoutes);

app.onError((error, c) => {
  if (error instanceof ConsoleError) return c.json({ error: error.message, code: error.code, values: error.values }, error.status);
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  if (error instanceof z.ZodError)
    return c.json({ error: "Review the required fields and their formats", code: "invalidFields" }, 400);
  if (error instanceof SyntaxError) return c.json({ error: "Expected a JSON request", code: "invalidJson" }, 400);
  if (error.name === "GraphqlResponseError" && "errors" in error && Array.isArray(error.errors) &&
      error.errors.some(issue => issue?.type === "FORBIDDEN" && issue?.path?.includes("createCommitOnBranch"))) {
    const permissions = "contents=write" + (c.req.path === "/api/projects/initialize" ? " + workflows=write" : "");
    return c.json({ error: "GitHub denied the commit. Check repository permissions: " + permissions,
      code: "githubPermissions", values: { permissions } }, 403);
  }
  const status = "status" in error ? error.status : undefined;
  if (status === 401) {
    if (c.get("authMode") !== "bearer") clearSession(c);
    return c.json({ error: "The GitHub session expired. Sign in again.", code: "sessionExpired" }, 401);
  }
  if (status === 404) return c.json({ error: "Resource not found. Check the repository and GitHub App installation access.", code: "githubNotFound" }, 404);
  if (status === 403)
    return c.json({ error: "GitHub did not grant access to this operation", code: "accessDenied" }, 403);
  if (status === 405 && c.req.path.endsWith("/merge"))
    return c.json({ error: "GitHub blocked this merge.", code: "mergeUnavailable" }, 409);
  if (status === 409 || status === 422)
    return c.json(
      { error: "GitHub rejected this change. Refresh and review the repository state.", code: "changeRejected" },
      409,
    );
  return c.json({ error: "Could not complete the operation with GitHub", code: "githubUnavailable" }, 502);
});

export default app;
