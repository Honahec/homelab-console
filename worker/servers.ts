import { Hono } from "hono";
import { z } from "zod";
import { readArtifact, readJobLog } from "./artifacts.ts";
import {
  defaultBranch,
  fileAt,
  hostPattern,
  hostSourceAt,
  mainRevision,
  openChange,
  protectedFiles,
  repository,
  revisionPattern,
} from "./github.ts";
import type { Environment } from "./session.ts";
import { hostEnrollment } from "../shared/host-enrollment.ts";
import { ConsoleError } from "./console-error.ts";
import {
  consoleWorkerName,
  hasHostTunnelBinding,
  hostTunnelNames,
  provisionCloudflareTunnel,
} from "./cloudflare-tunnel.ts";
import { readEnvironmentViaVPC } from "./host-environment.ts";
import { redeployedAfterEnvironmentWrite } from "./environment-deployment.ts";

export const serverRoutes = new Hono<Environment>();
const production = "production";
const revisionSchema = z.string().regex(revisionPattern);
const hostId = z
  .string()
  .regex(hostPattern)
  .refine((host) => !protectedFiles.has(host + ".cue"));
type Repo = ReturnType<typeof repository>;
const hostWorkflow = "host-lifecycle.yml";
const operationSchema = z.enum(["bootstrap", "adopt", "retire", "environment", "read-environment", "setup-tunnel"]);
type Operation = z.infer<typeof operationSchema>;

function prefix(host: string) {
  return "HOMELAB_" + host.toUpperCase().replaceAll("-", "_");
}

function missing(error: unknown) {
  return error instanceof Error && "status" in error && error.status === 404;
}

async function environmentVariables({ client, owner, repo }: Repo) {
  let total = 0;
  const variables = await client.paginate(
    "GET /repos/{owner}/{repo}/environments/{environment_name}/variables",
    {
      owner,
      repo,
      environment_name: production,
      per_page: 30,
    },
    ({ data }) => {
      total = Math.max(total, data.total_count ?? 0);
      return data;
    },
  );
  const result = Object.fromEntries(variables.map(({ name, value }) => [name, value]));
  if (Object.keys(result).length < total) throw new Error("Incomplete environment variables list");
  return result;
}

async function setVariable(
  { client, owner, repo }: Repo,
  name: string,
  value: string,
  existing: Record<string, string>,
) {
  const args = { owner, repo, environment_name: production, name, value };
  if (existing[name] === value) return;
  if (existing[name] === undefined) {
    await client.request(
      "POST /repos/{owner}/{repo}/environments/{environment_name}/variables",
      args,
    );
  } else {
    await client.request(
      "PATCH /repos/{owner}/{repo}/environments/{environment_name}/variables/{name}",
      args,
    );
  }
}

const sealedSecret = z.object({
  keyId: z.string().min(1).max(100),
  ciphertext: z
    .string()
    .min(64)
    .max(12000)
    .regex(/^[A-Za-z0-9+/]+=*$/),
});
type SealedSecret = z.infer<typeof sealedSecret>;

async function setSecrets({ client, owner, repo }: Repo, secrets: Record<string, SealedSecret>) {
  for (const [secret_name, value] of Object.entries(secrets)) {
    await client.request(
      "PUT /repos/{owner}/{repo}/environments/{environment_name}/secrets/{secret_name}",
      {
        owner,
        repo,
        environment_name: production,
        secret_name,
        key_id: value.keyId,
        encrypted_value: value.ciphertext,
      },
    );
  }
}

async function removeSettings({ client, owner, repo }: Repo, key: string, all: boolean) {
  const entries = [key + "_BOOTSTRAP_USER"];
  const secrets = [key + "_BOOTSTRAP_KEY"];
  if (all) {
    entries.push(
      key + "_SSH_HOST",
      key + "_SSH_PORT",
      key + "_SSH_USER",
      key + "_SSH_FINGERPRINT",
      key + "_ENV_RECIPIENT",
    );
    secrets.push(key + "_SSH_KEY");
  }
  for (const name of entries) {
    await client
      .request("DELETE /repos/{owner}/{repo}/environments/{environment_name}/variables/{name}", {
        owner,
        repo,
        environment_name: production,
        name,
      })
      .catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
  }
  for (const secret_name of secrets) {
    await client
      .request(
        "DELETE /repos/{owner}/{repo}/environments/{environment_name}/secrets/{secret_name}",
        {
          owner,
          repo,
          environment_name: production,
          secret_name,
        },
      )
      .catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
  }
  const [remaining, secretList] = await Promise.all([
    environmentVariables({ client, owner, repo }),
    client.request("GET /repos/{owner}/{repo}/environments/{environment_name}/secrets", {
      owner,
      repo,
      environment_name: production,
      per_page: 100,
    }),
  ]);
  if (
    entries.some((name) => name in remaining) ||
    secretList.data.total_count > secretList.data.secrets.length ||
    secretList.data.secrets.some((item) => secrets.includes(item.name))
  ) {
    throw new Error("Unable to verify host settings cleanup");
  }
}

async function dispatch(
  { client, owner, repo }: Repo,
  host: string,
  revision: string,
  operation: Operation,
  payload?: string,
) {
  const { data } = await client.request(
    "POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches",
    {
      owner,
      repo,
      workflow_id: hostWorkflow,
      ref: defaultBranch,
      inputs: { host, revision, operation, ...(payload ? { payload } : {}) },
      headers: { "X-GitHub-Api-Version": "2026-03-10" },
    },
  );
  return data?.workflow_run_id;
}

serverRoutes.get("/encryption-key", async (c) => {
  const { owner, repo, client } = repository(c);
  const { data } = await client.request(
    "GET /repos/{owner}/{repo}/environments/{environment_name}/secrets/public-key",
    {
      owner,
      repo,
      environment_name: production,
    },
  );
  return c.json({ keyId: data.key_id, publicKey: data.key });
});

async function enrollmentRevisions(target: Repo, host: string, enrollment: string, heads: string[]) {
  const revisions = [...new Set(heads)].filter(head => revisionPattern.test(head));
  if (!revisions.length) return new Set<string>();
  const fields = revisions.map((revision, index) =>
    'r' + index + ':object(expression:"' + revision + ':config/' + host + '.cue"){...on Blob{text}}'
  );
  const data = await target.client.graphql<{
    repository: Record<string, { text?: string | null } | null>;
  }>('query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){' + fields.join(" ") + '}}', {
    owner: target.owner, repo: target.repo,
  });
  return new Set(revisions.filter((_, index) =>
    hostEnrollment(data.repository["r" + index]?.text ?? undefined) === enrollment
  ));
}

async function requireCurrentEnrollment(
  target: Repo,
  host: string,
  current: string,
  observed: string,
  requireUnchanged: boolean,
) {
  const currentSource = await hostSourceAt(target, host, current);
  const observedSource = current === observed ? currentSource : await hostSourceAt(target, host, observed);
  const enrollment = hostEnrollment(currentSource);
  if (!currentSource || !observedSource ||
      (enrollment ? enrollment !== hostEnrollment(observedSource) : currentSource !== observedSource)) {
    throw new ConsoleError(409, "The result belongs to an earlier host registration.", "staleHostRun");
  }
  if (requireUnchanged && currentSource !== observedSource)
    throw new ConsoleError(409, "The host changed since retirement.", "staleRetirement");
  return enrollment;
}

serverRoutes.get("/:host", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const requested = c.req.query("run");
  const runId = requested ? z.coerce.number().int().positive().parse(requested) : undefined;
  const progress = c.req.query("progress");
  const target = repository(c);
  const { owner, repo, client } = target;
  const variables = environmentVariables(target);
  // Run validation can return before the environment lookup is needed.
  void variables.catch(() => undefined);
  const [{ data }, source] = await Promise.all([
    client.request("GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs", {
      owner,
      repo,
      workflow_id: hostWorkflow,
      branch: defaultBranch,
      per_page: 100,
    }),
    hostSourceAt(target, host, defaultBranch),
  ]);
  const enrollment = hostEnrollment(source);
  let runs = data.workflow_runs.filter((run) =>
    run.display_title.endsWith(" · " + host) && run.display_title !== "read-environment · " + host,
  );
  if (enrollment) {
    const revisions = await enrollmentRevisions(target, host, enrollment, runs.map(run => run.head_sha));
    runs = runs.filter(run => revisions.has(run.head_sha));
  } else {
    // A legacy inventory can still have runs from before its ID was reused.
    const retirement = runs.findIndex(run =>
      run.display_title === "retire · " + host && run.status === "completed");
    if (retirement >= 0) {
      const restarted = runs.slice(0, retirement).some(run => run.display_title === "bootstrap · " + host);
      runs = runs.slice(0, restarted ? retirement : retirement + 1);
    }

    if (source) {
      // If an unmarked host file changed, show the current action again so the
      // operator can run it against the updated inventory.
      const latest = new Map<string, typeof runs[number]>();
      for (const run of runs) {
        if (!latest.has(run.display_title)) latest.set(run.display_title, run);
      }
      const credentials = [...latest.values()].filter(run =>
        !run.display_title.startsWith("environment · ") &&
        !run.display_title.startsWith("setup-tunnel · ") &&
        run.conclusion === "success");
      const stale = new Set(await Promise.all(credentials.map(async run =>
        await hostSourceAt(target, host, run.head_sha) === source ? "" : run.display_title
      )));
      runs = runs.filter(run => !stale.has(run.display_title));
    }
  }
  const isCredentialRun = (title: string) =>
    title === "bootstrap · " + host || title === "adopt · " + host;
  const isTrackedProgressRun = (title: string) =>
    isCredentialRun(title) || title === "setup-tunnel · " + host;
  const run = runId ? runs.find((item) => item.id === runId) : runs[0];
  if (runId && !run && (progress === "ssh" || progress === "environment" || progress === "tunnel")) {
    // The dispatch ID may be readable before it appears in the workflow listing.
    const found = await client
      .request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
        owner,
        repo,
        run_id: runId,
      })
      .catch((error: unknown) => {
        if (!missing(error)) throw error;
        return undefined;
      });
    if (found) {
      const item = found.data;
      const matchesTitle =
        progress === "ssh"
          ? isTrackedProgressRun(item.display_title)
          : progress === "tunnel"
            ? item.display_title === "setup-tunnel · " + host
            : item.display_title === "environment · " + host;
      if (
        item.path !== ".github/workflows/host-lifecycle.yml" ||
        item.head_branch !== defaultBranch ||
        !matchesTitle ||
        (enrollment && hostEnrollment(await hostSourceAt(target, host, item.head_sha)) !== enrollment)
      )
        return c.json({ error: "任务与当前主机的操作不匹配。", code: "wrongHostOperation" }, 409);
      runs.push(item);
      runs.sort((a, b) => Number(b.id) - Number(a.id));
    }
  }
  const latest = runs[0];
  const progressRun =
    progress === "ssh" && latest && isTrackedProgressRun(latest.display_title)
      ? latest
      : undefined;
  const [vars, jobs] = await Promise.all([
    variables,
    progressRun
      ? client
          .request(
            "GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}/jobs",
            {
              owner,
              repo,
              run_id: Number(progressRun.id),
              attempt_number: progressRun.run_attempt ?? 1,
              per_page: 100,
            },
          )
          .catch((error: unknown) => {
            if (missing(error)) return undefined;
            throw error;
          })
      : undefined,
  ]);
  let ageMissing = false;
  if (progressRun?.display_title === "adopt · " + host && progressRun.conclusion === "failure") {
    const failed = jobs?.data.jobs.find(
      (job) => job.name === "host" && job.conclusion === "failure",
    );
    const step = failed?.steps?.find(
      (step) => step.name === "Run host operation" && step.conclusion === "failure",
    );
    if (failed && step) {
      const token = c.get("session").token;
      const log = await readJobLog(target, Number(failed.id), token, step.number)
        .catch(() => readJobLog(target, Number(failed.id), token))
        .catch(() => "");
      ageMissing = /^(?:[\dT:.Z-]+\s+)?The existing host needs the age package\s*$/m.test(log);
    }
  }
  const recipient = vars[prefix(host) + "_ENV_RECIPIENT"];
  const writeRun = progress === "environment" && runId !== undefined
    ? runs.find((item) => item.id === runId && item.display_title === "environment · " + host)
    : undefined;
  const redeployed = writeRun?.status === "completed" && writeRun.conclusion === "success"
    ? await redeployedAfterEnvironmentWrite(target, host, writeRun, c.get("session").token)
      .catch(() => false)
    : undefined;
  const tunnelNames = hostTunnelNames(c.get("project").id, host);
  return c.json({
    recipient,
    ready: Boolean(recipient && !vars[prefix(host) + "_BOOTSTRAP_USER"]),
    redeployed,
    tunnel: {
      configured: hasHostTunnelBinding(c, host),
      ...tunnelNames,
      workerName: consoleWorkerName(c),
      accountId:
        c.env.OBSERVABILITY_ACCOUNT_ID && /^[a-f0-9]{32}$/i.test(c.env.OBSERVABILITY_ACCOUNT_ID)
          ? c.env.OBSERVABILITY_ACCOUNT_ID
          : undefined,
    },
    runs: runs.map((run) => ({
      id: run.id,
      title: run.display_title,
      url: run.html_url,
      status: run.status,
      conclusion: run.conclusion,
      updatedAt: run.updated_at,
    })),
    progress: progressRun
      ? {
          id: progressRun.id,
          url: progressRun.html_url,
          ageMissing,
          jobs: (jobs?.data.jobs ?? []).map(({ id, name, status, conclusion, steps }) => ({
            id,
            name,
            status,
            conclusion,
            steps: (steps ?? []).map(({ number, name, status, conclusion }) => ({
              number,
              name,
              status,
              conclusion,
            })),
          })),
        }
      : null,
  });
});

serverRoutes.post("/:host/bootstrap", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const body = z
    .object({
      revision: revisionSchema,
      endpoint: z
        .string()
        .max(253)
        .regex(/^[a-zA-Z0-9:][a-zA-Z0-9.:-]*$/),
      port: z.number().int().min(1).max(65535),
      user: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
      fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/),
      bootstrapKey: sealedSecret,
      deployKey: sealedSecret,
    })
    .parse(await c.req.json());
  const target = repository(c);
  const { client, owner, repo } = target;
  if ((await mainRevision(client, owner, repo)) !== body.revision) {
    return c.json({ error: "main changed. Reload the host before enrollment.", code: "staleEnrollment" }, 409);
  }
  await client.request("GET /repos/{owner}/{repo}/contents/{path}", {
    owner,
    repo,
    path: "config/" + host + ".cue",
    ref: body.revision,
  });

  const key = prefix(host);
  const existing = await environmentVariables(target);
  const endpoint = {
    [key + "_SSH_HOST"]: body.endpoint,
    [key + "_SSH_PORT"]: String(body.port),
    [key + "_SSH_FINGERPRINT"]: body.fingerprint,
    [key + "_SSH_USER"]: "homelab",
  };
  for (const [name, value] of Object.entries(endpoint)) {
    if (existing[name] !== undefined && existing[name] !== value) {
      return c.json({ error: "The saved SSH target differs from this enrollment", code: "enrollmentMismatch" }, 409);
    }
  }
  const saved = await client
    .request("GET /repos/{owner}/{repo}/environments/{environment_name}/secrets/{secret_name}", {
      owner,
      repo,
      environment_name: production,
      secret_name: key + "_SSH_KEY",
    })
    .then(() => true)
    .catch((error: unknown) => {
      if (missing(error)) return false;
      throw error;
    });
  if (saved && !existing[key + "_BOOTSTRAP_USER"]) {
    return c.json({ error: "This server already has a deployment key", code: "keyExists" }, 409);
  }
  for (const [name, value] of Object.entries({
    ...endpoint,
    [key + "_BOOTSTRAP_USER"]: body.user,
  })) {
    await setVariable(target, name, value, existing);
  }
  await setSecrets(target, {
    [key + "_BOOTSTRAP_KEY"]: body.bootstrapKey,
    ...(!saved ? { [key + "_SSH_KEY"]: body.deployKey } : {}),
  });
  return c.json({ id: await dispatch(target, host, body.revision, "bootstrap") }, 202);
});

serverRoutes.post("/:host/adopt", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const body = z
    .object({
      revision: revisionSchema,
      deployKey: sealedSecret,
      fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/),
    })
    .parse(await c.req.json());
  const target = repository(c);
  const { client, owner, repo } = target;
  if ((await mainRevision(client, owner, repo)) !== body.revision) {
    return c.json({ error: "main changed. Reload the host before adoption.", code: "staleAdoption" }, 409);
  }
  const legacy = host.toUpperCase().replaceAll("-", "_");
  const key = prefix(host);
  const existing = await environmentVariables(target);
  const settings = await Promise.all(
    [
      ["HOST", "SSH_HOST"],
      ["PORT", "SSH_PORT"],
      ["USER", "SSH_USER"],
    ].map(async ([old, current]) => {
      const { data } = await client.request("GET /repos/{owner}/{repo}/actions/variables/{name}", {
        owner,
        repo,
        name: legacy + "_" + old,
      });
      return [key + "_" + current, data.value] as const;
    }),
  );
  for (const [name, value] of [...settings, [key + "_SSH_FINGERPRINT", body.fingerprint]]) {
    if (existing[name] && existing[name] !== value)
      return c.json({ error: "The saved SSH target differs from this adoption", code: "adoptionMismatch" }, 409);
    await setVariable(target, name, value, existing);
  }
  const saved = await client
    .request("GET /repos/{owner}/{repo}/environments/{environment_name}/secrets/{secret_name}", {
      owner,
      repo,
      environment_name: production,
      secret_name: key + "_SSH_KEY",
    })
    .then(() => true)
    .catch((error: unknown) => {
      if (missing(error)) return false;
      throw error;
    });
  if (!saved) await setSecrets(target, { [key + "_SSH_KEY"]: body.deployKey });
  return c.json({ id: await dispatch(target, host, body.revision, "adopt") }, 202);
});

function legacyEntryNames(host: string) {
  const key = host.toUpperCase().replaceAll("-", "_");
  return {
    variables: ["HOST", "PORT", "USER"].map((suffix) => key + "_" + suffix),
    secret: key + "_SSH_KEY",
  };
}

serverRoutes.get("/legacy/entries", async (c) => {
  const hosts = z.array(hostId).min(1).parse(c.req.queries("host"));
  const { owner, repo, client } = repository(c);
  const params = { owner, repo, per_page: 100 };
  const [variables, secrets] = await Promise.all([
    client.paginate("GET /repos/{owner}/{repo}/actions/variables", params,
      (page) => page.data.map(({ name }) => name)),
    client.paginate("GET /repos/{owner}/{repo}/actions/secrets", params,
      (page) => page.data.map(({ name }) => name)),
  ]);
  const variableNames = new Set(variables);
  const secretNames = new Set(secrets);
  const counts = Object.fromEntries(hosts.map((host) => {
    const names = legacyEntryNames(host);
    const count = names.variables.filter((name) => variableNames.has(name)).length;
    return [host, count + Number(secretNames.has(names.secret))];
  }));
  return c.json(counts);
});

serverRoutes.post("/:host/cleanup-legacy", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const { run: run_id } = z.object({ run: z.number().int().positive() }).parse(await c.req.json());
  const target = repository(c);
  const { owner, repo, client } = target;
  const { data: run } = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
    owner,
    repo,
    run_id,
  });
  if (
    run.path !== ".github/workflows/deploy.yml" ||
    run.head_branch !== defaultBranch ||
    run.status !== "completed"
  ) {
    return c.json({ error: "Choose a completed deployment that verified the adopted host", code: "chooseVerifiedRun" }, 409);
  }
  const { data } = await client.request(
    "GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts",
    { owner, repo, run_id },
  );
  const artifact = data.artifacts.find(
    (entry) => entry.name === "deployment-" + host + "-" + run.run_attempt && !entry.expired,
  );
  if (!artifact) return c.json({ error: "The selected run did not verify this host", code: "hostUnverified" }, 409);
  const report = z
    .object({ host: hostId, state: z.string(), revision: revisionSchema.optional(), managed: z.boolean().optional() })
    .parse(
      await readArtifact(target, artifact.id, "deployment-result.json", c.get("session").token),
    );
  if (report.host !== host || report.state !== "verified" || !report.managed) {
    return c.json({ error: "Deploy successfully with the managed credentials first", code: "deployWithCredentials" }, 409);
  }
  const currentRevision = await mainRevision(client, owner, repo);
  const hostFile = "config/" + host + ".cue";
  const [verified, current] = await Promise.all([
    fileAt(target, hostFile, report.revision ?? run.head_sha),
    fileAt(target, hostFile, currentRevision),
  ]);
  if (verified !== current) {
    return c.json({ error: "The host configuration changed since this verification", code: "staleVerification" }, 409);
  }
  const names = legacyEntryNames(host);
  for (const name of names.variables) {
    await client
      .request("DELETE /repos/{owner}/{repo}/actions/variables/{name}", {
        owner,
        repo,
        name,
      })
      .catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
  }
  await client
    .request("DELETE /repos/{owner}/{repo}/actions/secrets/{secret_name}", {
      owner,
      repo,
      secret_name: names.secret,
    })
    .catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
  return c.json({ number: null });
});

serverRoutes.post("/:host/retire", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const { revision } = z.object({ revision: revisionSchema }).parse(await c.req.json());
  return c.json({ id: await dispatch(repository(c), host, revision, "retire") }, 202);
});

serverRoutes.post("/:host/environment", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const body = z
    .object({
      revision: revisionSchema,
      payload: z
        .string()
        .min(80)
        .max(16000)
        .regex(
          /^-----BEGIN AGE ENCRYPTED FILE-----\n(?:[A-Za-z0-9+/=]{1,64}\n)+-----END AGE ENCRYPTED FILE-----\n?$/,
        ),
    })
    .parse(await c.req.json());
  return c.json(
    { id: await dispatch(repository(c), host, body.revision, "environment", body.payload) },
    202,
  );
});

serverRoutes.post("/:host/tunnel/setup", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const body = z
    .object({
      revision: revisionSchema,
      accountId: z.string().trim().regex(/^[a-f0-9]{32}$/i),
      apiToken: z.string().trim().min(16).max(512),
      workerName: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional(),
    })
    .parse(await c.req.json());

  const target = repository(c);
  const { client, owner, repo } = target;
  if ((await mainRevision(client, owner, repo)) !== body.revision) {
    throw new ConsoleError(409, "The host configuration changed. Reload the server.", "staleServer");
  }
  const workflow = await fileAt(target, ".github/workflows/" + hostWorkflow, body.revision)
    .catch((error: unknown) => {
      if (!missing(error)) throw error;
      return undefined;
    });
  if (!workflow?.includes("setup-tunnel")) {
    throw new ConsoleError(
      409,
      "Update the private project's Starter to automate Cloudflare Tunnel setup.",
      "tunnelSetupRequiresStarter",
    );
  }
  const vars = await environmentVariables(target);
  const recipient = vars[prefix(host) + "_ENV_RECIPIENT"];
  if (!recipient || !/^age1[0-9a-z]{58}$/.test(recipient)) {
    throw new ConsoleError(
      409,
      "Initialize or adopt the server before configuring Cloudflare Tunnel access.",
      "tunnelSetupHostNotReady",
    );
  }

  const provisioned = await provisionCloudflareTunnel({
    accountId: body.accountId,
    apiToken: body.apiToken,
    workerName: body.workerName || consoleWorkerName(c),
    projectId: c.get("project").id,
    host,
  });

  const { Encrypter, armor } = await import("age-encryption");
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  const payload = armor.encode(
    await encrypter.encrypt(
      JSON.stringify({
        host,
        revision: body.revision,
        readerToken: provisioned.readerToken,
        tunnelToken: provisioned.tunnelToken,
        expiresAt: Math.floor(Date.now() / 1000) + 900,
      }),
    ),
  );

  const id = await dispatch(target, host, body.revision, "setup-tunnel", payload);
  return c.json(
    {
      id,
      url: `https://github.com/${owner}/${repo}/actions/runs/${id}`,
      tunnelName: provisioned.tunnelName,
      serviceName: provisioned.serviceName,
      bindingName: provisioned.bindingName,
      tokenSecretName: provisioned.tokenSecretName,
    },
    202,
  );
});

const environmentReport = "environment-result.json";

function environmentReadUnavailable() {
  return new ConsoleError(502, "Could not read values from the host.", "environmentReadFailed");
}

serverRoutes.post("/:host/environment/read", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const { revision, ...request } = z.object({
    revision: revisionSchema,
    recipient: z.string().regex(/^age1[0-9a-z]{58}$/),
    files: z.record(z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
      z.array(z.string().regex(/^(?:\*|[A-Z][A-Z0-9_]*)$/)).min(1)),
  }).parse(await c.req.json());
  const payload = JSON.stringify(request);
  if (!Object.keys(request.files).length || payload.length > 60_000) {
    throw new ConsoleError(400, "The environment read request is invalid or too large.", "invalidFields");
  }

  const target = repository(c);
  const direct = await readEnvironmentViaVPC(c, target, host, revision, payload);
  if (direct) return direct;
  const workflow = await fileAt(target, ".github/workflows/" + hostWorkflow, revision)
    .catch((error: unknown) => {
      if (!missing(error)) throw error;
      return undefined;
    });
  if (!workflow?.includes("read-environment")) {
    throw new ConsoleError(409, "Update the private project's Starter to read host values.", "environmentReadRequiresStarter");
  }
  const id = await dispatch(target, host, revision, "read-environment", payload);
  if (!Number.isSafeInteger(id) || id < 1) throw environmentReadUnavailable();
  return c.json({ id, url: `https://github.com/${target.owner}/${target.repo}/actions/runs/${id}` }, 202);
});

serverRoutes.get("/:host/environment/read/:id", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const run_id = z.coerce.number().int().positive().parse(c.req.param("id"));
  const revision = revisionSchema.parse(c.req.query("revision"));
  const session = c.get("session");
  const target = repository(c);
  const { client, owner, repo } = target;
  const run = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
    owner, repo, run_id,
  }).then(({ data }) => data).catch((error: unknown) => {
    if (!missing(error)) throw error;
    return undefined;
  });
  // GitHub can expose a dispatched run before its identifying metadata settles.
  if (!run || run.status !== "completed") return c.json({ ciphertext: null }, 202);
  const workflowPath = ".github/workflows/" + hostWorkflow;
  const workflowPaths = [workflowPath, `${workflowPath}@${defaultBranch}`, `${workflowPath}@refs/heads/${defaultBranch}`];
  if (
    !workflowPaths.includes(run.path) ||
    run.head_branch !== defaultBranch ||
    run.event !== "workflow_dispatch" ||
    run.display_title !== "read-environment · " + host ||
    run.actor?.login.toLowerCase() !== session.login.toLowerCase()
  ) {
    throw new ConsoleError(404, "No matching environment read run.", "wrongHostOperation");
  }
  if (run.head_sha !== revision) {
    throw new ConsoleError(409, "The host configuration changed. Reload the server.", "staleServer");
  }
  if (run.conclusion !== "success") throw environmentReadUnavailable();

  const name = "environment-result-" + (run.run_attempt ?? 1);
  const { data } = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts", {
    owner, repo, run_id, name,
  });
  const artifact = data.artifacts.find((entry) => entry.name === name && !entry.expired);
  if (!artifact) throw environmentReadUnavailable();
  const result = z.object({
    host: z.literal(host),
    revision: z.literal(revision),
    ciphertext: z.string().startsWith("-----BEGIN AGE ENCRYPTED FILE-----\n"),
  }).safeParse(await readArtifact(target, artifact.id, environmentReport, session.token, 2 * 1024 * 1024)
    .catch((error: unknown) => {
      if (error instanceof ConsoleError && error.code !== "artifactUnavailable") throw error;
      throw environmentReadUnavailable();
    }));
  if (!result.success) throw environmentReadUnavailable();
  return c.json({ ciphertext: result.data.ciphertext });
});

serverRoutes.post("/:host/remove-unreachable", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const {
    revision,
    run: run_id,
    confirmation,
  } = z
    .object({
      revision: revisionSchema,
      run: z.number().int().positive(),
      confirmation: hostId,
    })
    .parse(await c.req.json());
  const target = repository(c);
  const { owner, repo, client } = target;
  if (confirmation !== host || (await mainRevision(client, owner, repo)) !== revision) {
    return c.json({ error: "Refresh the server and confirm its ID", code: "confirmHost" }, 409);
  }
  const { data: run } = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
    owner,
    repo,
    run_id,
  });
  if (
    run.path !== ".github/workflows/host-lifecycle.yml" ||
    run.head_branch !== defaultBranch ||
    run.display_title !== "retire · " + host ||
    run.status !== "completed" ||
    run.conclusion === "success"
  ) {
    return c.json({ error: "A completed unsuccessful retirement is required", code: "retirementRequired" }, 409);
  }
  const { data: jobs } = await client.request(
    "GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs",
    {
      owner,
      repo,
      run_id,
    },
  );
  if (
    !jobs.jobs.some((job) =>
      job.steps?.some(
        (step) => step.name === "Check inventory and revision" && step.conclusion === "success",
      ),
    )
  ) {
    return c.json({ error: "The retirement did not pass inventory validation", code: "retirementInvalid" }, 409);
  }
  const path = "config/" + host + ".cue";
  const [attempted, current] = await Promise.all([
    fileAt(target, path, run.head_sha),
    fileAt(target, path, revision),
  ]);
  if (attempted !== current)
    return c.json({ error: "The host changed since the retirement attempt", code: "staleRetirement" }, 409);
  const number = await openChange(target, {
    revision,
    host,
    title: "config(" + host + "): remove unreachable host",
    source: null,
    body:
      "GitHub credentials were removed. Remote Compose shutdown and key revocation remain unverified. Retirement run #" +
      run_id +
      ".",
  }, () => removeSettings(target, prefix(host), true));
  return c.json({ number });
});

const resultSchema = z.object({
  host: hostId,
  revision: revisionSchema,
  state: z.enum(["bootstrapped", "adopted", "retired"]),
  recipient: z.string().optional(),
});

serverRoutes.post("/:host/finish", async (c) => {
  const host = hostId.parse(c.req.param("host"));
  const body = z
    .object({
      revision: revisionSchema,
      operation: z.enum(["bootstrap", "adopt", "retire"]),
      run: z.number().int().positive(),
    })
    .parse(await c.req.json());
  const target = repository(c);
  const { client, owner, repo } = target;
  if ((await mainRevision(client, owner, repo)) !== body.revision) {
    return c.json({ error: "main changed. Reload the server before finishing.", code: "staleServer" }, 409);
  }
  const { data: run } = await client.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
    owner,
    repo,
    run_id: body.run,
  });
  if (
    !run.path.startsWith(".github/workflows/host-lifecycle.yml") ||
    run.head_branch !== defaultBranch ||
    run.conclusion !== "success"
  ) {
    return c.json(
      { error: "The selected server operation has not completed at this revision", code: "operationIncomplete" },
      409,
    );
  }
  const { data: artifacts } = await client.request(
    "GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts",
    {
      owner,
      repo,
      run_id: body.run,
    },
  );
  const artifact = artifacts.artifacts.find(
    (entry) => entry.name === "host-result-" + run.run_attempt && !entry.expired,
  );
  if (!artifact) return c.json({ error: "The server did not report its result", code: "missingResult" }, 409);
  const result = resultSchema.parse(
    await readArtifact(target, artifact.id, "host-result.json", c.get("session").token),
  );
  if (
    result.host !== host ||
    result.revision !== run.head_sha ||
    result.state !==
      { bootstrap: "bootstrapped", adopt: "adopted", retire: "retired" }[body.operation]
  ) {
    return c.json({ error: "The result does not match the selected host operation", code: "wrongResult" }, 409);
  }
  const enrollment = await requireCurrentEnrollment(
    target, host, body.revision, result.revision, body.operation === "retire",
  );
  if (!enrollment && body.revision !== result.revision) {
    const boundary = (body.operation === "retire" ? "bootstrap" : "retire") + " · " + host;
    const newer = client.paginate.iterator("GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs", {
      owner, repo, workflow_id: "host-lifecycle.yml", branch: defaultBranch,
      created: ">=" + run.created_at, per_page: 100,
    });
    for await (const page of newer) {
      if (page.data.some(item => item.display_title === boundary &&
          (item.created_at > run.created_at || (item.created_at === run.created_at && Number(item.id) > Number(run.id))))) {
        throw new ConsoleError(409, "The result belongs to an earlier host registration.", "staleHostRun");
      }
    }
  }
  const key = prefix(host);
  if (body.operation === "bootstrap" || body.operation === "adopt") {
    if (!result.recipient) return c.json({ error: "No environment key was reported", code: "missingKey" }, 409);
    const existing = await environmentVariables(target);
    await setVariable(target, key + "_ENV_RECIPIENT", result.recipient, existing);
    await removeSettings(target, key, false);
    return c.json({ number: null });
  }
  const number = await openChange(target, {
    revision: body.revision,
    host,
    title: "config(" + host + "): remove retired host",
    source: null,
  }, () => removeSettings(target, key, true));
  return c.json({ number });
});
