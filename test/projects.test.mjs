import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import manifest from "../package.json" with { type: "json" };
import { privateDeploymentVersion } from "../shared/deployment-notes.ts";
import { mergeText } from "../worker/starter-merge.ts";
import { test } from "node:test";
import { Hono } from "hono";
import app from "../worker/index.ts";
import { github } from "../worker/github.ts";
import { createSession } from "../worker/session.ts";

const origin = "https://console.example";
const env = { SESSION_SECRET: "unit-test-session-secret-32-characters" };
const login = new Hono().get("/", async (c) => {
  await createSession(c, { login: "tester", token: "test-only" }, 3600);
  return c.text("");
});

async function browser(bindings = {}) {
  const cookie = (await login.request(origin, {}, env)).headers.get("set-cookie").split(";")[0];
  let binding = "";
  return async (path, body, id) => {
    const response = await app.request(
      origin + "/api/" + path,
      {
        method: body ? "POST" : "GET",
        headers: {
          Origin: origin,
          Cookie: [cookie, binding].join("; "),
          "Content-Type": "application/json",
          "X-Homelab-Project": id ?? "",
        },
        body: body && JSON.stringify(body),
      },
      { ...env, ...bindings },
    );
    const updated = response.headers.get("set-cookie");
    if (updated) binding = updated.split(";")[0];
    return response;
  };
}

const meta = {
  visibility: "private",
  default_branch: "main",
  name: "lab",
  full_name: "tester/lab",
  owner: { login: "tester" },
  id: 9,
};
const paths = [
  "cue.mod/module.cue",
  "config/schema.cue",
  "config/outputs.cue",
  ...["deploy", "validate", "host-lifecycle"].map((name) => ".github/workflows/" + name + ".yml"),
];
const tree = { tree: paths.map((path) => ({ type: "blob", path })) };
function mockGitHub(t, handle) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const key = (options.method ?? "GET") + " " + new URL(url).pathname;
    calls.push(key);
    const result = await handle(key, options.body && JSON.parse(options.body), new URL(url), new Headers(options.headers));
    assert.notEqual(result, undefined, key);
    const response = result instanceof Response ? result :
      Response.json(result, { status: typeof result.status === "number" ? result.status : 200 });
    Object.defineProperty(response, "url", { value: String(url) });
    return response;
  });
  return calls;
}

test("VPC environment reads require repository write access and a matching unprotected revision", async (t) => {
  const revision = "a".repeat(40);
  const payload = { recipient: "age1" + "q".repeat(58), files: { demo: ["EXAMPLE"] } };
  const ciphertext = "-----BEGIN AGE ENCRYPTED FILE-----\nexample\n-----END AGE ENCRYPTED FILE-----\n";
  const token = "sample-token-for-testing-environment-read";
  const environment = { protection_rules: [], deployment_branch_policy: null };
  let branchPolicies = [];
  let customRules = 0;
  let canWrite = true;
  let serviceStatus = 200;
  let callsToHost = 0;
  const calls = mockGitHub(t, (key) => {
    if (key === "GET /repos/tester/lab") return { ...meta, permissions: { push: canWrite } };
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "GET /repos/tester/lab/environments/production") return environment;
    if (key === "GET /repos/tester/lab/environments/production/deployment_protection_rules")
      return { total_count: customRules };
    if (key === "GET /repos/tester/lab/environments/production/deployment-branch-policies")
      return { total_count: branchPolicies.length, branch_policies: branchPolicies };
    if (key === "GET /repos/tester/lab/git/ref/heads%2Fmain") return { object: { sha: revision } };
    if (key === "GET /repos/tester/lab/contents/.github%2Fworkflows%2Fhost-lifecycle.yml")
      return { type: "file", encoding: "base64", content: btoa("read-environment") };
    if (key === "POST /repos/tester/lab/actions/workflows/host-lifecycle.yml/dispatches")
      return canWrite ? { workflow_run_id: 42 } : { status: 403 };
  });

  const request = await browser({
    HOMELAB_ENV_TOKEN_9_DEMO: token,
    HOMELAB_ENV_9_DEMO: {
      async fetch(request) {
        callsToHost++;
        assert.equal(request.method, "POST");
        assert.equal(new URL(request.url).pathname, "/environment");
        assert.equal(request.headers.get("Authorization"), "Bearer " + token);
        assert.equal(request.headers.get("X-Homelab-Host"), "demo");
        assert.equal(request.headers.get("X-Homelab-Revision"), revision);
        assert.deepEqual(await request.json(), payload);
        return new Response(ciphertext, { status: serviceStatus, headers: { "Content-Type": "application/octet-stream" } });
      },
    },
  });
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const read = (sha = revision, project = "9") => request("hosts/demo/environment/read", { revision: sha, ...payload }, project);
  assert.equal((await read(revision, "8")).status, 409);
  assert.equal((await read("b".repeat(40))).status, 409, calls.join("\n"));
  assert.equal(callsToHost, 0);
  const direct = await read();
  assert.equal(direct.status, 200);
  assert.equal(direct.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(direct.headers.get("Cache-Control"), "no-store");
  assert.equal(await direct.text(), ciphertext);
  assert.equal(calls.some((key) => key.endsWith("/dispatches")), false);

  canWrite = false;
  assert.equal((await read()).status, 403);
  canWrite = true;
  environment.protection_rules.push({ type: "required_reviewers" });
  assert.equal((await read()).status, 202);
  environment.protection_rules.length = 0;
  customRules = 1;
  assert.equal((await read()).status, 202);
  assert.equal(callsToHost, 1);
  customRules = 0;
  environment.protection_rules.push({ type: "branch_policy" });
  environment.deployment_branch_policy = { custom_branch_policies: true, protected_branches: false };
  branchPolicies = [{ type: "branch", name: "release/*" }];
  assert.equal((await read()).status, 202);
  assert.equal(callsToHost, 1);
  branchPolicies = [{ type: "branch", name: "main" }];
  assert.equal((await read()).status, 200);
  assert.equal(callsToHost, 2);
  environment.protection_rules.length = 0;
  environment.deployment_branch_policy = null;
  serviceStatus = 409;
  assert.equal((await read()).status, 202);
  assert.equal(callsToHost, 3);
});

test("environment reads return only encrypted results from the requesting user's matching run", async (t) => {
  const revision = "a".repeat(40);
  const workflow = ".github/workflows/host-lifecycle.yml";
  const ciphertext = "-----BEGIN AGE ENCRYPTED FILE-----\n" + "a".repeat(18_000);
  const run = {
    path: workflow + "@refs/heads/main", head_branch: "main", head_sha: revision,
    event: "workflow_dispatch", display_title: "Manage server", actor: { login: "tester" },
    status: "queued", conclusion: null, run_attempt: 2,
  };
  const files = { demo: ["SHARED_KEY"], web: ["TOKEN"] };
  const recipient = "age1" + "q".repeat(58);
  let available = false;
  const dispatch = "/repos/tester/lab/actions/workflows/host-lifecycle.yml/dispatches";
  const calls = mockGitHub(t, (key, body, url) => {
    if (key === "GET /repos/tester/lab") return meta;
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "GET /repos/tester/lab/contents/" + encodeURIComponent(workflow)) {
      assert.equal(url.searchParams.get("ref"), revision);
      return { type: "file", encoding: "base64", content: Buffer.from(available ? "read-environment" : "environment").toString("base64") };
    }
    if (key === "POST " + dispatch) {
      assert.deepEqual(body, { ref: "main", inputs: {
        host: "demo", revision, operation: "read-environment", payload: JSON.stringify({ recipient, files }),
      } });
      return { workflow_run_id: 42 };
    }
    if (key === "GET /repos/tester/lab/actions/runs/42") return run;
    if (key === "GET /repos/tester/lab/actions/runs/42/artifacts") {
      assert.equal(url.searchParams.get("name"), "environment-result-2");
      return { artifacts: [{ id: 12, name: "environment-result-2", expired: false }] };
    }
    if (key === "GET /repos/tester/lab/actions/artifacts/12/zip")
      return new Response(zipSync({ "environment-result.json": Buffer.from(JSON.stringify({
        host: "demo", revision, ciphertext,
      })) }));
  });

  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const start = (project = "9") => request("hosts/demo/environment/read", { revision, recipient, files }, project);
  assert.equal((await start("8")).status, 409);
  assert.equal((await (await start()).json()).code, "environmentReadRequiresStarter");
  assert.equal(calls.includes("POST " + dispatch), false);
  available = true;
  assert.equal((await start()).status, 202);

  const poll = (host = "demo", head = revision) => request(`hosts/${host}/environment/read/42?revision=${head}`, undefined, "9");
  const queued = await poll();
  assert.equal(queued.status, 202);
  assert.deepEqual(await queued.json(), { ciphertext: null });
  run.status = "in_progress";
  assert.equal((await poll()).status, 202);
  Object.assign(run, {
    status: "completed", conclusion: "success",
    display_title: "read-environment · demo", actor: { login: "someone-else" },
  });
  assert.equal((await poll()).status, 404);
  run.actor.login = "tester";
  assert.equal((await poll("other")).status, 404);
  assert.equal((await poll("demo", "b".repeat(40))).status, 409);
  run.path = workflow + "@refs/heads/other";
  assert.equal((await poll()).status, 404);
  assert.equal(calls.some((key) => key.endsWith("/artifacts")), false);
  run.path = workflow + "@refs/heads/main";
  const result = await poll();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(await result.json(), { ciphertext });
});

test("a later deployment clears the successful environment write for its host", async (t) => {
  const written = "2026-12-02T08:10:00Z";
  const before = "2026-12-02T08:09:59Z";
  const after = "2026-12-02T08:11:00Z";
  const write = {
    id: 42, display_title: "environment · demo", updated_at: written,
    status: "in_progress", conclusion: null,
  };
  const deployment = {
    id: 43, event: "workflow_dispatch", display_title: "Redeploy host other",
    created_at: after, updated_at: after, run_attempt: 2,
  };
  const artifact = { name: "deployment-other-2", id: 12, created_at: after, expired: false };
  const report = { host: "demo", state: "missing_env", observedAt: after };
  const calls = mockGitHub(t, (key, _body, url) => {
    if (key.endsWith("/git/trees/main")) return tree;
    if (key.endsWith("/tester/lab")) return meta;
    if (key.endsWith("/contents/config%2Fdemo.cue")) return { status: 404 };
    if (key.endsWith("/production/variables")) return { total_count: 0, variables: [] };
    if (key.endsWith("/host-lifecycle.yml/runs")) return { workflow_runs: [write] };
    if (key.endsWith("/deploy.yml/runs")) return { workflow_runs: [deployment] };
    if (key.endsWith("/runs/43/artifacts")) {
      assert.equal(url.searchParams.get("name"), "deployment-demo-2");
      return { artifacts: [artifact] };
    }
    if (key.endsWith("/actions/artifacts/12/zip"))
      return new Response(zipSync({ "deployment-result.json": Buffer.from(JSON.stringify(report)) }));
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const refresh = async () => {
    const response = await request("hosts/demo?progress=environment&run=42", undefined, "9");
    assert.equal(response.status, 200);
    return (await response.json()).redeployed;
  };
  assert.equal(await refresh(), undefined);
  assert.equal(calls.some((key) => key.endsWith("/deploy.yml/runs")), false);
  Object.assign(write, { status: "completed", conclusion: "success" });
  assert.equal(await refresh(), false);
  deployment.display_title = "Redeploy host demo";
  deployment.created_at = before;
  assert.equal(await refresh(), false);
  deployment.created_at = after;
  assert.equal(await refresh(), true);

  Object.assign(deployment, { event: "push", display_title: "Update image" });
  artifact.name = "deployment-demo-2";
  assert.equal(await refresh(), false);
  report.state = "verified";
  report.observedAt = before;
  assert.equal(await refresh(), false);
  report.observedAt = after;
  assert.equal(await refresh(), true);
});

test("private GHCR resolves a digest through the Worker token for its signed-in account", async (t) => {
  const source = "ghcr.io/example/private-api:latest";
  const digest = "sha256:" + "a".repeat(64);
  const token = "sample-registry-pat";
  let tokenAccepted = true;
  let signedLookups = 0;
  const calls = mockGitHub(t, (key, body, url, headers) => {
    if (key === "GET /repos/tester/lab") return meta;
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "GET /token") {
      assert.equal(url.origin, "https://ghcr.io");
      const authorization = headers.get("Authorization");
      if (!authorization) return new Response(null, { status: 403 });
      signedLookups++;
      assert.equal(authorization, "Basic " + btoa("Tester:" + token));
      assert.equal(url.searchParams.get("scope"), "repository:example/private-api:pull");
      if (!tokenAccepted) return new Response(null, { status: 401 });
      return { token: "sample-registry-bearer" };
    }
    if (key === "HEAD /v2/example/private-api/manifests/latest") {
      assert.equal(headers.get("Authorization"), "Bearer sample-registry-bearer");
      return new Response(null, { headers: { "Docker-Content-Digest": digest } });
    }
    if (key === "POST /repos/tester/lab/actions/workflows/resolve-image.yml/dispatches")
      return { workflow_run_id: 97 };
  });

  const request = await browser({ GHCR_USERNAME: "Tester", GHCR_TOKEN: token });
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const pinned = await request("images/resolve", { source }, "9");
  assert.equal(pinned.status, 200);
  assert.deepEqual(await pinned.json(), { source: "ghcr.io/example/private-api@" + digest });
  assert.equal(signedLookups, 1);
  assert.equal(calls.some((key) => key.endsWith("/dispatches")), false);

  tokenAccepted = false;
  assert.equal((await request("images/resolve", { source }, "9")).status, 202);
  assert.equal(signedLookups, 2);
  const differentUser = await browser({ GHCR_USERNAME: "Other", GHCR_TOKEN: token });
  assert.equal((await differentUser("projects/bind", { name: "tester/lab" })).status, 200);
  assert.equal((await differentUser("images/resolve", { source }, "9")).status, 202);
  assert.equal(signedLookups, 2);
});

test("private GHCR lookups dispatch in the bound project and pin only the matching result", async (t) => {
  const source = "ghcr.io/example/private-api:latest";
  const digest = "sha256:" + "a".repeat(64);
  const workflow = ".github/workflows/resolve-image.yml";
  const dispatch = "POST /repos/tester/lab/actions/workflows/resolve-image.yml/dispatches";
  const run = { path: workflow, head_branch: "main", event: "workflow_dispatch", run_attempt: 2, status: "queued", conclusion: null };
  let workflowAvailable = true;
  let runVisible = false;
  const calls = mockGitHub(t, (key, body, url) => {
    if (key === "GET /repos/tester/lab") return meta;
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "GET /token") {
      assert.equal(url.origin, "https://ghcr.io");
      return new Response(null, { status: 403 });
    }
    if (key === dispatch) {
      assert.deepEqual(body, { ref: "main", inputs: { source } });
      return workflowAvailable ? { workflow_run_id: 97 } : { status: 404, message: "Not Found" };
    }
    if (key === "GET /repos/tester/lab/actions/runs/97")
      return runVisible ? run : { status: 404, message: "Not Found" };
    if (key === "GET /repos/tester/lab/actions/runs/97/artifacts") {
      assert.equal(url.searchParams.get("name"), "image-resolution-2");
      return { artifacts: [{ id: 24, name: "image-resolution-2", expired: false }] };
    }
    if (key === "GET /repos/tester/lab/actions/artifacts/24/zip")
      return new Response(zipSync({ "image-resolution.json": Buffer.from(JSON.stringify({ source, digest })) }));
  });

  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  assert.equal((await request("images/resolve", { source }, "8")).status, 409);
  assert.equal(calls.includes(dispatch), false);
  assert.equal((await request("images/resolve", { source: "ghcr.io/../api:latest" }, "9")).status, 400);
  assert.equal(calls.includes(dispatch), false);

  const started = await request("images/resolve", { source }, "9");
  assert.equal(started.status, 202);
  assert.deepEqual(await started.json(), { id: 97 });
  const poll = (image = source) => request("images/resolve/97?source=" + encodeURIComponent(image), undefined, "9");
  assert.equal((await poll()).status, 202);
  runVisible = true;
  assert.equal((await poll()).status, 202);
  run.status = "completed";
  run.conclusion = "failure";
  assert.equal((await (await poll()).json()).code, "ghcrImageUnavailable");
  run.conclusion = "success";
  run.path = ".github/workflows/deploy.yml";
  assert.equal((await poll()).status, 404);
  assert.equal(calls.includes("GET /repos/tester/lab/actions/runs/97/artifacts"), false);
  run.path = workflow;
  assert.equal((await poll("ghcr.io/example/other:latest")).status, 502);
  assert.deepEqual(await (await poll()).json(), { source: "ghcr.io/example/private-api@" + digest });

  workflowAvailable = false;
  const missing = await request("images/resolve", { source }, "9");
  assert.equal(missing.status, 409);
  assert.equal((await missing.json()).code, "imageLookupWorkflowUnavailable");
});

test("public GHCR lookups return the registry digest without a workflow run", async (t) => {
  const name = "ghcr.io/example/public-api";
  const digest = "sha256:" + "a".repeat(64);
  const calls = mockGitHub(t, (key) => {
    if (key === "GET /repos/tester/lab") return meta;
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "GET /token") return { token: "example" };
    if (key === "HEAD /v2/example/public-api/manifests/latest")
      return new Response(null, { headers: { "Docker-Content-Digest": digest } });
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const resolved = await request("images/resolve", { source: name + ":latest" }, "9");
  assert.equal(resolved.status, 200);
  assert.deepEqual(await resolved.json(), { source: name + "@" + digest });
  assert.equal(calls.some((key) => key.includes("/actions/")), false);
});

function mockProjectCache(t) {
  const entries = new Map();
  const cache = {
    async match(key) {
      const entry = entries.get(key);
      if (entry && entry.expiresAt > Date.now()) return new Response(entry.body);
    },
    async put(key, response) {
      const ttl = Number(response.headers.get("Cache-Control").match(/^max-age=(\d+)$/)?.[1]);
      assert.ok(ttl > 0);
      const body = await response.arrayBuffer();
      entries.set(key, { body, expiresAt: Date.now() + ttl * 1000 });
    },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { open: async () => cache },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else delete globalThis.caches;
  });
  return cache;
}

test("bind verifies private layout and rejects stale tabs and changed visibility before repository operations", async (t) => {
  let visibility = "public";
  let layout = { tree: [] };
  const calls = mockGitHub(
    t,
    (key) =>
      ({
        "GET /repos/tester/lab": { ...meta, visibility },
        "GET /repos/tester/lab/git/trees/main": layout,
        "GET /repos/tester/lab/pulls": [],
      })[key],
  );
  const request = await browser();
  const bind = () => request("projects/bind", { name: "tester/lab" });
  assert.equal((await bind()).status, 403);
  visibility = "private";
  assert.equal((await bind()).status, 409);
  layout = tree;
  assert.equal((await bind()).status, 200);
  assert.equal((await request("changes", undefined, "8")).status, 409);
  assert.deepEqual(await (await request("changes", undefined, "9")).json(), { changes: [] });
  visibility = "public";
  assert.equal((await request("changes", undefined, "9")).status, 403);
  assert.deepEqual(
    calls.filter((key) => key.endsWith("/pulls")),
    ["GET /repos/tester/lab/pulls"],
  );
});

test("GitHub JSON reads preserve integers outside the safe range and digit strings", async (t) => {
  mockGitHub(t, () => new Response(
    '{ "id": 9007199254740993, "items": [-9007199254740993], "label": "9007199254740993n" }',
    { headers: { "Content-Type": "application/json; charset=utf-8" } },
  ));
  const { data } = await github("test-only").request("GET /repos/{owner}/{repo}", {
    owner: "tester", repo: "lab",
  });
  assert.deepEqual(data, {
    id: 9007199254740993n, items: [-9007199254740993n], label: "9007199254740993n",
  });
});

test("configuration snapshots preserve encrypted values and are scoped by repository and revision", async (t) => {
  const cache = mockProjectCache(t);
  let revision = "a".repeat(40);
  let denyContents = false;
  const values = Array.from({ length: 320 }, (_, index) =>
    `  EXAMPLE_${index}: "-----BEGIN AGE ENCRYPTED FILE-----\\n${"a".repeat(450)}\\n-----END AGE ENCRYPTED FILE-----\\n"\n`,
  ).join("");
  const files = {
    "cue.mod/module.cue": 'module: "example.com/homelab"\n',
    "homelab-schema.cue": "package homelab\n",
    "homelab-outputs.cue": "package homelab\n",
    "config/00-package.cue": "package homelab\n",
    "config/node.cue": "package homelab\n// 配置示例\nhosts: node: services: web: initialEnv: {\n" + values + "}\n",
  };
  const otherMeta = { ...meta, id: 10, name: "lab-other", full_name: "tester/lab-other" };
  const calls = mockGitHub(t, (key, _body, url) => {
    const path = decodeURIComponent(key);
    const file = path.split("/contents/")[1];
    if (file) {
      assert.equal(url.searchParams.get("ref"), revision);
      if (file === "config") return Object.keys(files).filter(path => path.startsWith("config/"))
        .map(path => ({ name: path.slice("config/".length), path, type: "file" }));
      return {
        type: "file", encoding: "base64",
        content: Buffer.from(files[file]).toString("base64").replace(/.{60}/g, "$&\n"),
      };
    }
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab-other": otherMeta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "GET /repos/tester/lab-other/git/trees/main": tree,
      "GET /repos/tester/lab/git/ref/heads/main": denyContents ? { status: 403 } : { object: { sha: revision } },
      "GET /repos/tester/lab-other/git/ref/heads/main": { object: { sha: revision } },
    })[path];
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const read = async (project = "9") => {
    const response = await request("config", undefined, project);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.match(response.headers.get("Content-Type"), /^application\/json/);
    assert.deepEqual(await response.json(), { revision, files });
    return response.headers.get("X-Request-Id");
  };
  const contentCalls = () => calls.filter(key => key.includes("/contents/")).length;

  const first = await read();
  assert.equal(contentCalls(), 6);
  const repeated = await read();
  assert.equal(contentCalls(), 6);
  assert.ok(first && repeated);
  assert.notEqual(repeated, first);
  assert.equal(calls.filter(key => key.includes("/git/ref/")).length, 2);

  denyContents = true;
  assert.equal((await request("config", undefined, "9")).status, 403);
  assert.equal(contentCalls(), 6);
  denyContents = false;
  revision = "b".repeat(40);
  await read();
  assert.equal(contentCalls(), 12);

  assert.equal((await request("projects/bind", { name: "tester/lab-other" })).status, 200);
  assert.equal((await request("config", undefined, "9")).status, 409);
  await read("10");
  assert.equal(contentCalls(), 18);

  t.mock.method(cache, "match", async () => { throw new Error("cache read failed"); });
  t.mock.method(cache, "put", async () => { throw new Error("cache write failed"); });
  await read("10");
  assert.equal(contentCalls(), 24);
});

test("cancellation targets the current deployment attempt and waits for GitHub's conclusion", async (t) => {
  const path = "GET /repos/tester/lab/actions/runs/52";
  const cancel = "POST /repos/tester/lab/actions/runs/52/cancel";
  const run = {
    path: ".github/workflows/deploy.yml",
    run_attempt: 2,
    head_branch: "main",
    head_sha: "a".repeat(40),
    status: "in_progress",
    conclusion: null,
  };
  let rejection = false;
  const calls = mockGitHub(t, (key) => {
    if (key === cancel)
      return rejection ? Response.json({ message: "Conflict" }, { status: 409 }) : new Response(null, { status: 202 });
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      [path]: run,
      ["GET /repos/tester/lab/commits/" + run.head_sha + "/pulls"]: [],
      [path + "/jobs"]: { jobs: [] },
      [path + "/artifacts"]: { total_count: 0, artifacts: [] },
    })[key];
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const submit = (attempt) => request("deployments/52/cancel", { attempt }, "9");
  assert.equal((await submit(1)).status, 409);
  run.path = ".github/workflows/validate.yml";
  assert.equal((await submit(2)).status, 400);
  run.path = ".github/workflows/deploy.yml";
  run.head_branch = "feature";
  assert.equal((await submit(2)).status, 409);
  run.head_branch = "main";
  assert.equal(calls.includes(cancel), false);
  assert.equal((await submit(2)).status, 202);
  const detail = async () => (await request("deployments/52", undefined, "9")).json();
  assert.equal((await detail()).conclusion, null);
  rejection = true;
  assert.equal((await (await submit(2)).json()).code, "cancelDeploymentRejected");
  Object.assign(run, { status: "completed", conclusion: "cancelled" });
  const completed = await detail();
  assert.equal(completed.canCancel, false);
  assert.equal(completed.conclusion, "cancelled");
  assert.equal((await submit(2)).status, 409);
  assert.equal(calls.filter(key => key === cancel).length, 2);
});

test("failed run details retain the last error and record only the diagnosis in the operation log", async (t) => {
  const path = "GET /repos/tester/lab/actions/runs/52";
  const jobPath = "GET /repos/tester/lab/actions/jobs/97";
  const run = { path: ".github/workflows/deploy.yml", head_sha: "a".repeat(40), status: "completed", conclusion: "failure" };
  const step = { number: 3, name: "Configure SSH", conclusion: "failure", started_at: "2026-12-01T15:00:00Z", completed_at: "2026-12-01T15:00:10Z" };
  const job = { id: 97, run_id: 52, conclusion: "failure", steps: [step] };
  const line = "ssh: connect to host web.example port 22: Connection refused";
  const events = [];
  t.mock.method(console, "error", event => events.push(event));
  let fallback = false;
  mockGitHub(t, key => {
    if (key === jobPath + "/steps/3/logs")
      return fallback ? new Response(null, { status: 404 }) : new Response("setup\n".repeat(20000) + line + "\n");
    if (key === jobPath + "/logs")
      return new Response("2026-12-01T14:00:00Z No GHCR credential is available.\n2026-12-01T15:00:05Z " + line);
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      [path]: run,
      [jobPath]: job,
      [path + "/jobs"]: { total_count: 1, jobs: [job] },
      [path + "/artifacts"]: { total_count: 0, artifacts: [] },
      ["GET /repos/tester/lab/commits/" + run.head_sha + "/pulls"]: [],
    })[key];
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const { preview, jobs } = await (await request("deployments/52", undefined, "9")).json();
  assert.equal(jobs[0].failedStep, step.name);
  assert.equal(preview.truncated, true);
  assert.equal(preview.stepOnly, true);
  assert.equal(preview.evidence, line);
  assert.equal(events.at(-1).diagnosis, "sshRefused");
  assert.doesNotMatch(JSON.stringify(events), /web\.example/);
  fallback = true;
  const output = await (await request("deployments/52/log/97?scope=step", undefined, "9")).json();
  assert.equal(output.stepOnly, false);
  assert.equal(output.reason, "sshRefused");
  assert.equal(output.evidence, line);
});

test("deployment history follows workflow run pages and stops at the last page", async (t) => {
  const pages = [];
  const revision = "a".repeat(40);
  mockGitHub(t, (key, body, url) => {
    if (key.endsWith("/actions/workflows/deploy.yml/runs")) {
      const page = url.searchParams.get("page");
      pages.push(page);
      assert.equal(url.searchParams.get("branch"), "main");
      assert.equal(url.searchParams.get("per_page"), "30");
      assert.equal(url.searchParams.get("exclude_pull_requests"), "true");
      const headers = page === "1" ? { Link: '<https://api.github.com/example?page=2>; rel="next"' } : {};
      return Response.json({
        workflow_runs: [{ id: Number(page), head_sha: revision, display_title: "Example deployment" }],
      }, { headers });
    }
    if (key === "POST /graphql") {
      assert.deepEqual(body.variables, { owner: "tester", repo: "lab", base: "main" });
      return { data: { repository: { pullRequests: { nodes: [
        { number: 14, title: "Example configuration change", headRefName: "console/hosts/node/0",
          isCrossRepository: false, mergeCommit: { oid: revision } },
      ] } } } };
    }
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "GET /repos/tester/lab/actions/artifacts": { total_count: 0, artifacts: [] },
    })[key];
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const first = await (await request("deployments", undefined, "9")).json();
  assert.equal(first.hasNextPage, true);
  assert.equal(first.runs[0].id, 1);
  assert.deepEqual(first.runs[0].source, {
    title: "Example configuration change", manual: false, pull: 14, consoleChange: true,
  });
  const last = await (await request("deployments?page=2", undefined, "9")).json();
  assert.equal(last.hasNextPage, false);
  assert.equal(last.runs[0].id, 2);
  assert.equal((await request("deployments?page=0", undefined, "9")).status, 400);
  assert.deepEqual(pages, ["1", "2"]);
});

test("manual deployments are titled by their target independently of the revision's pull request", async (t) => {
  const revision = "a".repeat(40);
  const pullTitle = "Update sample configuration";
  const cases = [
    { title: "Redeploy host demo-edge", source: { manual: true, host: "demo-edge" } },
    { title: "Redeploy all active hosts", source: { manual: true, host: null } },
    { title: pullTitle, source: { title: "Manual deployment", manual: true } },
    { title: "Merge and deploy console changes", source: { manual: true, batch: true } },
    { title: pullTitle, event: "push", source: { manual: false, pull: 14, consoleChange: true } },
  ];
  const runs = cases.map(({ title, event = "workflow_dispatch" }, index) => ({
    id: index + 50,
    event,
    display_title: title,
    head_sha: revision,
    head_commit: { message: pullTitle },
    path: ".github/workflows/deploy.yml",
    head_branch: "main",
    status: "queued",
  }));
  const calls = mockGitHub(t, (key) => {
    const run = runs.find(({ id }) => key === "GET /repos/tester/lab/actions/runs/" + id);
    if (run) return run;
    if (key.endsWith("/jobs")) return { jobs: [] };
    if (key.endsWith("/artifacts")) return { artifacts: [], total_count: 0 };
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "GET /repos/tester/lab/actions/workflows/deploy.yml/runs": { workflow_runs: runs },
      "POST /graphql": { data: { repository: { pullRequests: { nodes: [
        { number: 14, title: pullTitle, headRefName: "console/hosts/demo-edge/0",
          isCrossRepository: false, mergeCommit: { oid: revision } },
      ] } } } },
      ["GET /repos/tester/lab/commits/" + revision + "/pulls"]: [{
        number: 14, title: pullTitle, merged_at: "2026-12-02T08:00:00Z", merge_commit_sha: revision,
        base: { ref: "main", repo: { full_name: "tester/lab" } },
        head: { ref: "console/hosts/demo-edge/0", repo: { full_name: "tester/lab" } },
      }],
    })[key];
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const history = await (await request("deployments", undefined, "9")).json();
  for (const [index, { title, source }] of cases.entries()) {
    const expected = { title, ...source };
    assert.deepEqual(history.runs[index].source, expected);
    const detail = await (await request("deployments/" + runs[index].id, undefined, "9")).json();
    assert.deepEqual(detail.source, expected);
  }
  assert.equal(calls.filter(key => key.endsWith("/commits/" + revision + "/pulls")).length, 1);
});

test("deployment history shares markers across pages and refreshes them when a run completes", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  mockProjectCache(t);
  const run = {
    id: 52, head_sha: "a".repeat(40), display_title: "Example deployment",
    status: "completed", conclusion: "success", run_attempt: 1,
    created_at: new Date(now - 60_000).toISOString(),
    run_started_at: new Date(now - 60_000).toISOString(),
    updated_at: new Date(now - 30_000).toISOString(),
  };
  const verified = "deployment-outcome-verified";
  const missingEnv = "deployment-outcome-missing_env";
  const artifact = (name, created_at) => ({ name, created_at, workflow_run: { id: run.id } });
  const markers = [artifact(verified, run.updated_at)];
  let denyActions = false;
  let failOneList = false;
  const calls = mockGitHub(t, (key, _body, url) => {
    if (key.endsWith("/actions/artifacts")) {
      const name = url.searchParams.get("name");
      if (failOneList && name === missingEnv) return { status: 503 };
      return { artifacts: markers.filter(marker => marker.name === name) };
    }
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "POST /graphql": { data: { repository: { pullRequests: { nodes: [] } } } },
      "GET /repos/tester/lab/actions/workflows/deploy.yml/runs": denyActions
        ? { status: 403 } : { workflow_runs: [run] },
      "GET /repos/tester/lab/actions/runs/52/jobs": { jobs: [] },
    })[key];
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const read = async (outcome, page = 1) => {
    const response = await request("deployments?page=" + page, undefined, "9");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal((await response.json()).runs[0].outcome, outcome);
  };
  const artifactCalls = () => calls.filter(key => key.endsWith("/actions/artifacts")).length;

  await read("verified");
  assert.equal(artifactCalls(), 6);
  now += 10_000;
  await read("verified", 2);
  assert.equal(artifactCalls(), 6);

  denyActions = true;
  assert.equal((await request("deployments", undefined, "9")).status, 403);
  assert.equal(artifactCalls(), 6);
  denyActions = false;

  run.status = "in_progress";
  run.conclusion = null;
  run.run_attempt = 2;
  run.run_started_at = new Date(now).toISOString();
  await read(undefined);
  assert.equal(artifactCalls(), 6);
  now += 5_000;
  run.status = "completed";
  run.conclusion = "success";
  run.updated_at = new Date(now - 2_000).toISOString();
  markers.push(artifact(missingEnv, run.updated_at));
  await read("missing_env");
  assert.equal(artifactCalls(), 12);

  now += 26_000;
  failOneList = true;
  await read("workflow_complete");
  assert.equal(artifactCalls(), 18);
  failOneList = false;
  await read("missing_env");
  assert.equal(artifactCalls(), 24);
});

test("create seeds only a new private project and resumes after environment setup fails", async (t) => {
  let seeded = false;
  let envReady = false;
  const calls = mockGitHub(t, (key, body) => {
    if (key === "POST /user/repos") {
      assert.deepEqual(body, { name: "lab", private: true, auto_init: true });
      return meta;
    }
    if (key === "GET /repos/tester/lab") return meta;
    if (key === "GET /repos/tester/lab/commits/main")
      return {
        sha: "first",
        files: [{ filename: "README.md" }],
        parents: seeded ? [{}] : [],
      };
    if (key === "POST /graphql") {
      const { input } = body.variables;
      assert.equal(input.expectedHeadOid, "first");
      assert.equal(input.branch.repositoryNameWithOwner, "tester/lab");
      const files = input.fileChanges.additions.map((file) => file.path);
      for (const path of paths.filter((p) => !p.startsWith("config/")))
        assert.ok(files.includes(path), path);
      for (const path of ["homelab-schema.cue", "homelab-outputs.cue", ".homelab-starter-version", ".github/workflows/resolve-image.yml"])
        assert.ok(files.includes(path), path);
      assert.deepEqual(files.filter((path) => path.startsWith("config/")).sort(), [
        "config/00-package.cue",
      ]);
      seeded = true;
      return { data: { createCommitOnBranch: { commit: { oid: "second" } } } };
    }
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "PUT /repos/tester/lab/environments/production")
      return envReady ? {} : { status: 403, message: "forbidden" };
  });
  const request = await browser();
  assert.equal((await request("projects/create", { name: "lab" })).status, 201);
  assert.equal((await request("changes", undefined, "9")).status, 409);
  assert.equal((await request("projects/initialize", { id: "8" })).status, 409);
  assert.equal((await request("projects/initialize", { id: "9" })).status, 403);
  envReady = true;
  assert.equal((await request("projects/initialize", { id: "9" })).status, 200);
  assert.equal((await (await request("session")).json()).project.pending, false);
  assert.equal(calls.filter((key) => key === "POST /graphql").length, 1);
});

test("Starter sync respects project binding, updates managed files on a PR branch and reuses the PR on retry", async (t) => {
  const path = ".github/workflows/resolve-image.yml";
  const src = "name: Resolve GHCR image\n";
  const oid = createHash("sha1")
    .update("blob " + Buffer.byteLength(src) + "\0" + src)
    .digest("hex");
  const release = "a".repeat(40);
  const tag = "v" + manifest.version;
  const item = (path, sha = "b".repeat(40)) => ({ path, type: "blob", mode: "100644", sha });
  const upstreamTree = (next) => ({
    tree: [
      item("starter/config/schema.cue"),
      ...(next ? [item("starter/workflows/resolve-image.yml", oid)] : []),
      item("starter/config/example.cue", next ? oid : "c".repeat(40)),
      item("starter/README.md", next ? oid : "c".repeat(40)),
    ],
  });
  let opened = false;
  let marker;
  let deploymentSha;
  const writes = [];
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "codeload.github.com")
      return new Response(
        zipSync({
          ["homelab-console-" + release + "/starter/workflows/resolve-image.yml"]: Buffer.from(src),
        }),
      );
    const key = (options.method ?? "GET") + " " + decodeURIComponent(pathname);
    if (key.startsWith("GET ")) reads.push(key);
    if (key === "GET /repos/tester/lab") return Response.json(meta);
    if (key === "GET /repos/tester/lab/git/trees/main") return Response.json(tree);
    if (key === "GET /repos/tester/lab/commits/main")
      return Response.json({ sha: "head", commit: { tree: { sha: "local-tree" } } });
    if (key === "GET /repos/tester/lab/git/trees/local-tree")
      return Response.json({
        tree: [
        ...(deploymentSha ? [item(path, deploymentSha)] : []),
          ...(marker ? [item(".homelab-starter-version")] : []),
          item("config/example.cue", "custom"),
          item("config/schema.cue"),
          item("README.md", "custom"),
        ],
      });
    if (key === "GET /repos/tester/lab/contents/.homelab-starter-version")
      return marker === undefined ? Response.json({ message: "Not Found" }, { status: 404 }) :
        Response.json({ type: "file", encoding: "base64", content: Buffer.from(marker).toString("base64") });
    if (key === "GET /repos/tester/lab/pulls") {
      assert.equal(searchParams.get("head"), "tester:starter-sync/" + tag);
      return Response.json(
        opened
          ? [
              {
                head: { repo: { id: 9 } },
                base: { repo: { id: 9 } },
                html_url: "https://github.com/tester/lab/pull/4",
              },
            ]
          : [],
      );
    }
    if (key.startsWith("GET /repos/Honahec/homelab-console/commits/"))
      return Response.json({ sha: release });
    if (key.startsWith("GET /repos/Honahec/homelab-console/git/trees/"))
      return Response.json(upstreamTree(key.endsWith(release)));
    const body = JSON.parse(options.body);
    writes.push(key);
    if (key === "POST /repos/tester/lab/git/trees") {
      assert.equal(body.base_tree, "local-tree");
      assert.deepEqual(
        body.tree.map((x) => x.path).sort(),
        (deploymentSha === oid ? [".homelab-starter-version"] : [path, ".homelab-starter-version"]).sort(),
      );
      if (deploymentSha !== oid) assert.equal(body.tree.find((x) => x.path === path).content, src);
      assert.equal(body.tree.find((x) => x.path === ".homelab-starter-version").content, tag + "\n");
      return Response.json({ sha: "new-tree" });
    }
    if (key === "POST /repos/tester/lab/git/commits") {
      assert.deepEqual(body.parents, ["head"]);
      return Response.json({ sha: "new-commit" });
    }
    if (key === "POST /repos/tester/lab/git/refs") {
      assert.equal(body.ref, "refs/heads/starter-sync/" + tag);
      return Response.json({});
    }
    if (key === "POST /repos/tester/lab/pulls") {
      assert.equal(body.base, "main");
      assert.equal(body.head, "starter-sync/" + tag);
      opened = true;
      return Response.json({ html_url: "https://github.com/tester/lab/pull/4" });
    }
    throw Error(key);
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const sync = (id) => request("project/starter-update", { tag, acknowledgeBreaking: false }, id);
  const status = async () => (await request("project/starter-update", undefined, "9")).json();
  assert.equal((await request("project/starter-update", undefined, "stale")).status, 409);
  reads.length = 0;
  marker = tag;
  assert.deepEqual(await status(), { state: "current", pull: null });
  const markerReads = ["GET /repos/tester/lab", "GET /repos/tester/lab/contents/.homelab-starter-version"];
  assert.deepEqual(reads, markerReads);
  marker = "v9999.0.0";
  assert.match((await status()).error, /高于当前控制台版本/);
  marker = "invalid";
  assert.match((await status()).error, /版本记录/);
  marker = undefined;
  deploymentSha = oid;
  reads.length = 0;
  assert.deepEqual(await status(), { state: "required", pull: null });
  assert.deepEqual(reads, [...markerReads, "GET /repos/tester/lab/pulls"]);
  deploymentSha = undefined;
  assert.deepEqual(await status(), { state: "required", pull: null });
  assert.equal(writes.length, 0);
  assert.equal((await sync("stale")).status, 409);
  assert.equal((await sync("9")).status, 201);
  assert.deepEqual(await (await sync("9")).json(), {
    pull: "https://github.com/tester/lab/pull/4",
  });
  assert.deepEqual(await status(), { state: "open", pull: "https://github.com/tester/lab/pull/4" });
  marker = tag;
  assert.deepEqual(await status(), { state: "current", pull: null });
  assert.equal(writes.length, 4);

  // Even a manually updated repository needs a PR to record its version.
  marker = undefined;
  deploymentSha = oid;
  opened = false;
  assert.equal((await sync("9")).status, 201);
  assert.equal(writes.length, 8);
});

test("console-only releases retain the last private deployment version", () => {
  const notes = "## v2.0.1\n<!-- private-deployment-files: false -->\n" +
    "## v2.0.0\n<!-- private-deployment-files: true -->\n";
  assert.equal(privateDeploymentVersion(notes, "v2.0.1"), "v2.0.0");
  assert.equal(privateDeploymentVersion("## v1.0.0\nOriginal release", "v1.0.0"), "v1.0.0");
});

test("three-way Starter updates retain local settings, recognize shared deletions and reject overlapping edits", () => {
  assert.equal(
    mergeText("one\ntwo\nthree\n", "new\ntwo\nthree\n", "one\ntwo\ncustom\n"),
    "new\ntwo\ncustom\n",
  );
  assert.equal(mergeText("a\nb\nc\nd\n", "a\nd\n", "a\nb\nd\n"), "a\nd\n");
  assert.equal(mergeText("a\nb\n", "a\nc\n", "a\nd\n"), null);
  assert.equal(mergeText("a\nb\n", "a\nx\nb\n", "a\ny\nb\n"), null);
});

test("environment writes accept browser age armor and dispatch only ciphertext", async (t) => {
  const { armor, Encrypter, generateX25519Identity, identityToRecipient } = await import("age-encryption");
  const enc = new Encrypter();
  enc.addRecipient(await identityToRecipient(await generateX25519Identity()));
  const payload = armor.encode(await enc.encrypt("example secret"));
  const revision = "a".repeat(40);
  const dispatched = [];
  mockGitHub(t, (key, body) => {
    if (key.endsWith("/dispatches")) {
      dispatched.push(body.inputs);
      return { workflow_run_id: 42 };
    }
    return { "GET /repos/tester/lab": meta, "GET /repos/tester/lab/git/trees/main": tree }[key];
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const send = (payload) => request("hosts/node/environment", { revision, payload }, "9");
  assert.equal((await send("example secret")).status, 400);
  assert.equal((await send(payload)).status, 202);
  assert.deepEqual(dispatched, [{ host: "node", revision, operation: "environment", payload }]);
});

test("host status reads its encryption recipient from a later production variables page", async (t) => {
  const variablesPath = "/repos/tester/lab/environments/production/variables";
  const recipient = "age1example";
  const firstPage = Array.from({ length: 30 }, (_, i) => ({ name: `EXAMPLE_${i}`, value: "value" }));
  const pages = [];
  let variablesStarted = false;
  let hasNextPage = false;
  mockGitHub(t, async (key, _body, url) => {
    if (key === "GET " + variablesPath) {
      variablesStarted = true;
      const page = url.searchParams.get("page") ?? "1";
      pages.push(page);
      if (page === "2") {
        return { total_count: 31, variables: [{ name: "HOMELAB_NODE_ENV_RECIPIENT", value: recipient }] };
      }
      url.searchParams.set("page", "2");
      return Response.json({ total_count: 31, variables: firstPage }, {
        headers: hasNextPage ? { Link: `<${url.href}>; rel="next"` } : {},
      });
    }
    if (key.endsWith("/host-lifecycle.yml/runs")) {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(variablesStarted, true);
      return { workflow_runs: [] };
    }
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "GET /repos/tester/lab/contents/config%2Fnode.cue": { status: 404 },
    })[key];
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  assert.equal((await request("hosts/node", undefined, "9")).status, 502);

  hasNextPage = true;
  variablesStarted = false;
  const result = await request("hosts/node", undefined, "9");
  assert.equal(result.status, 200);
  const status = await result.json();
  assert.equal(status.ready, true);
  assert.equal(status.recipient, recipient);
  assert.deepEqual(pages, ["1", "1", "2"]);
});

test("SSH progress follows the dispatched run before the workflow list catches up", async (t) => {
  let visible = false;
  let title = "adopt · node";
  const calls = mockGitHub(t, (key) => {
    if (key.endsWith("/git/trees/main")) return tree;
    if (key.endsWith("/tester/lab")) return meta;
    if (key.endsWith("/contents/config%2Fnode.cue")) return { status: 404 };
    if (key.endsWith("/production/variables")) return { total_count: 0, variables: [] };
    if (key.endsWith("/host-lifecycle.yml/runs")) return { workflow_runs: [] };
    if (key.endsWith("/runs/42")) return visible ? {
      id: 42, path: ".github/workflows/host-lifecycle.yml", head_branch: "main",
      display_title: title, status: "in_progress", conclusion: null, run_attempt: 2,
      html_url: "https://github.com/example/lab/actions/runs/42",
    } : { status: 404 };
    if (key.endsWith("/runs/42/attempts/2/jobs")) return { jobs: [{
      id: 80, name: "host", status: "in_progress", conclusion: null,
      steps: [{ number: 2, name: "Run host operation", status: "in_progress", conclusion: null }],
    }] };
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const progress = () => request("hosts/node?progress=ssh&run=42", undefined, "9");
  assert.deepEqual((await (await progress()).json()).runs, []);
  visible = true;
  const data = await (await progress()).json();
  assert.equal(data.runs[0].id, 42);
  assert.equal(data.progress.jobs[0].steps[0].status, "in_progress");
  title = "adopt · another-host";
  assert.equal((await progress()).status, 409);
  assert.equal(calls.filter(key => key.endsWith("/jobs")).length, 1);
});

test("failed migrations report the age dependency only for its exact diagnostic", async (t) => {
  let log = "2026-12-01T01:02:03.456Z The existing host needs the age package\nprivate log marker";
  mockGitHub(t, key => {
    if (key.endsWith("/git/trees/main")) return tree;
    if (key.endsWith("/tester/lab")) return meta;
    if (key.endsWith("/contents/config%2Fnode.cue")) return { status: 404 };
    if (key.endsWith("/production/variables")) return { total_count: 0, variables: [] };
    if (key.endsWith("/host-lifecycle.yml/runs")) return { workflow_runs: [{
      id: 42, display_title: "adopt · node", status: "completed", conclusion: "failure", run_attempt: 1,
    }] };
    if (key.endsWith("/runs/42/attempts/1/jobs")) return { jobs: [{
      id: 80, name: "host", status: "completed", conclusion: "failure",
      steps: [{ number: 3, name: "Run host operation", status: "completed", conclusion: "failure" }],
    }] };
    if (key.endsWith("/jobs/80/steps/3/logs")) return new Response(log);
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const result = async () => (await request("hosts/node?progress=ssh", undefined, "9")).json();
  const data = await result();
  assert.equal(data.progress.ageMissing, true);
  assert.ok(!JSON.stringify(data).includes("private log marker"));
  log = "Permission denied (publickey)";
  assert.equal((await result()).progress.ageMissing, false);
});

test("legacy cleanup counts only the remaining repository entries for each host", async (t) => {
  let secretsDenied = false;
  const calls = mockGitHub(t, (key) => {
    if (key === "GET /repos/tester/lab") return meta;
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "GET /repos/tester/lab/actions/variables") return {
      total_count: 3,
      variables: ["DEMO_WEB_PORT", "DEMO_WEB_SSH_KEY", "HOMELAB_DEMO_DB_SSH_HOST"]
        .map((name) => ({ name, value: "example" })),
    };
    if (key === "GET /repos/tester/lab/actions/secrets") {
      if (secretsDenied) return Response.json({ message: "Forbidden" }, { status: 403 });
      return { total_count: 2, secrets: [{ name: "DEMO_JOB_SSH_KEY" }, { name: "DEMO_DB_HOST" }] };
    }
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const check = () => request("hosts/legacy/entries?host=demo-web&host=demo-job&host=demo-db", undefined, "9");
  assert.deepEqual(await (await check()).json(), { "demo-web": 1, "demo-job": 1, "demo-db": 0 });
  assert.equal(calls.filter((call) => call.includes("/actions/")).length, 2);
  secretsDenied = true;
  assert.equal((await check()).status, 403);
});

test("host submissions reserve one branch, recognize legacy PRs and recover an interrupted PR creation", async (t) => {
  const revision = "a".repeat(40);
  const uuid = "12345678-1234-1234-1234-123456789abc";
  const refs = new Map();
  const pulls = [];
  const addPull = (ref, number, state = "open", id = 9) => {
    const pull = { number, state, head: { ref, repo: { id } }, base: { repo: { id: 9 } } };
    pulls.unshift(pull);
    return pull;
  };
  const legacy = addPull("console/edge-" + uuid, 6);
  addPull("console/edge-west-" + uuid, 5);
  addPull("console/edge-" + uuid, 4, "open", 100);
  let interrupt = true;
  mockGitHub(t, (key, body, url) => {
    key = decodeURIComponent(key);
    if (key === "GET /repos/tester/lab") return meta;
    if (key.endsWith("/git/trees/main")) return tree;
    if (key.endsWith("/contents/config/edge.cue")) return { status: 404 };
    if (key.endsWith("/git/ref/heads/main")) return { object: { sha: revision } };
    if (key === "GET /repos/tester/lab/pulls") {
      const head = url.searchParams.get("head")?.replace("tester:", "");
      const state = url.searchParams.get("state");
      return pulls.filter(pr => (!head || pr.head.ref === head) && (state === "all" || pr.state === state));
    }
    if (key.includes("/git/commits/")) return { tree: { sha: "base" } };
    if (key === "POST /repos/tester/lab/git/trees") return { sha: body.tree[0].content };
    if (key === "POST /repos/tester/lab/git/refs") {
      const name = body.ref.replace("refs/heads/", "");
      if (refs.has(name)) return { status: 422 };
      refs.set(name, revision);
      return {};
    }
    if (key === "POST /graphql") {
      const { branch, expectedHeadOid, fileChanges } = body.variables.input;
      if (refs.get(branch.branchName) !== expectedHeadOid) return { errors: [{ message: "stale head" }] };
      refs.set(branch.branchName, Buffer.from(fileChanges.additions[0].contents, "base64").toString());
      return { data: { createCommitOnBranch: { commit: { oid: "saved" } } } };
    }
    if (key.startsWith("GET /repos/tester/lab/commits/")) {
      const sha = refs.get(key.slice("GET /repos/tester/lab/commits/".length));
      return { sha, commit: { tree: { sha } }, parents: [{ sha: revision }] };
    }
    if (key === "POST /repos/tester/lab/pulls") {
      if (interrupt) return { status: 503 };
      if (pulls.some(p => p.state === "open" && p.head.ref === body.head)) return { status: 422 };
      return addPull(body.head, 10 + pulls.length);
    }
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const submit = source => request("changes", { host: "edge", revision, title: "Update edge", source }, "9");
  assert.deepEqual((await (await submit("first")).json()).values, { host: "edge", number: "6" });
  assert.equal(refs.size, 0);
  legacy.state = "closed";
  assert.equal((await submit("first")).status, 502);
  interrupt = false;
  assert.equal((await submit("different")).status, 409);
  assert.equal((await submit("first")).status, 201);
  assert.equal(refs.size, 1);
  assert.equal((await submit("second")).status, 409);
  pulls[0].state = "closed";
  refs.delete(pulls[0].head.ref); // GitHub can delete the source branch after a merge.
  const concurrent = await Promise.all([submit("second"), submit("third")]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [201, 409]);
  assert.equal(refs.size, 1);
  assert.equal(pulls.filter(pr => pr.state === "open" && pr.head.ref.startsWith("console/hosts/edge/")).length, 1);
});

test("queueing a batch dispatches one private Deploy task with the selected revisions", async (t) => {
  const changes = [1, 2].map(number => ({ number, head: String(number).repeat(40) }));
  const dispatch = "POST /repos/tester/lab/actions/workflows/deploy.yml/dispatches";
  const calls = mockGitHub(t, (key, body) => {
    if (key === dispatch) {
      assert.equal(body.ref, "main");
      assert.deepEqual(JSON.parse(body.inputs.changes), changes);
      return { workflow_run_id: 88 };
    }
    return ({ "GET /repos/tester/lab": meta, "GET /repos/tester/lab/git/trees/main": tree })[key];
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  assert.equal((await request("changes/queue", [changes[0], changes[0]], "9")).status, 400);
  const response = await request("changes/queue", changes, "9");
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { id: 88 });
  assert.equal(calls.filter(key => key === dispatch).length, 1);
});

test("a single change uses the same validated workflow as a batch", async (t) => {
  const head = "a".repeat(40);
  const change = { state: "open", base: { ref: "main" }, head: {
    sha: head, ref: "console/hosts/node/0", repo: { full_name: "tester/lab" },
  } };
  const calls = mockGitHub(t, (key, body) => {
    if (key.endsWith("/dispatches")) {
      assert.deepEqual(JSON.parse(body.inputs.changes), [{ number: 17, head }]);
      return { workflow_run_id: 52 };
    }
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "GET /repos/tester/lab/pulls/17": change,
    })[key];
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  assert.equal((await request("changes/17/merge", { head: "b".repeat(40) }, "9")).status, 409);
  const queued = await request("changes/17/merge", { head }, "9");
  assert.equal(queued.status, 202);
  assert.deepEqual(await queued.json(), { id: 52 });
  assert.ok(calls.every(key => !key.endsWith("/merge")));
});

test("deployment history distinguishes a workflow completed while waiting for environment values", async (t) => {
  const revision = "a".repeat(40);
  const result = { host: "node", revision, observedAt: "2026-12-02T08:20:04Z", state: "missing_env", environmentFiles: ["wiki.env"] };
  const run = {
    id: 52, head_sha: revision, status: "completed", conclusion: "success", run_attempt: 1,
    path: ".github/workflows/deploy.yml", created_at: "2026-12-02T08:10:00Z",
    run_started_at: "2026-12-02T08:20:00Z", display_title: "Example deployment",
  };
  const outcome = "deployment-outcome-missing_env";
  const started = { name: outcome, created_at: result.observedAt, workflow_run: { id: run.id } };
  const outdated = { ...started, name: "deployment-outcome-verified", created_at: "2026-12-02T08:15:04Z" };
  const hostArtifact = { name: "deployment-node-1", id: 15, expired: false };
  const report = new Response(zipSync({ "deployment-result.json": new TextEncoder().encode(JSON.stringify(result)) }));
  mockGitHub(t, (key, _, url) => {
    if (key.endsWith("/artifacts/15/zip")) return report;
    if (key.endsWith("/actions/artifacts")) {
      const artifacts = [started, outdated].filter(item => item.name === url.searchParams.get("name"));
      return { total_count: artifacts.length, artifacts };
    }
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "POST /graphql": { data: { repository: { pullRequests: { nodes: [] } } } },
      "GET /repos/tester/lab/actions/workflows/deploy.yml/runs": { workflow_runs: [run] },
      "GET /repos/tester/lab/actions/runs/52": run,
      "GET /repos/tester/lab/actions/runs/52/artifacts": { total_count: 2, artifacts: [started, hostArtifact] },
      "GET /repos/tester/lab/actions/runs/52/jobs": { total_count: 1, jobs: [{ id: 1, name: "Deploy Example", conclusion: "success" }] },
      ["GET /repos/tester/lab/commits/" + revision + "/pulls"]: [],
    })[key];
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const { runs } = await (await request("deployments", undefined, "9")).json();
  assert.equal(runs[0].outcome, "missing_env");
  const detail = await (await request("deployments/52", undefined, "9")).json();
  assert.equal(detail.outcome, "missing_env");
  assert.deepEqual(detail.results, [result]);
});

test("completed deployment reports are reused while the current artifact and Actions access are verified", async (t) => {
  mockProjectCache(t);
  const revision = "a".repeat(40);
  const run = {
    id: 52, head_sha: revision, status: "completed", conclusion: "success", run_attempt: 1,
    path: ".github/workflows/deploy.yml", created_at: "2026-12-02T08:10:00Z",
  };
  const result = { host: "node", revision, observedAt: "2026-12-02T08:20:04Z", state: "verified", environmentFiles: [] };
  const artifact = { name: "deployment-node-1", id: 15, expired: false };
  let denyArtifactList = false;
  let corruptReport = true;
  const calls = mockGitHub(t, key => {
    if (key.endsWith("/zip"))
      return corruptReport
        ? new Response(zipSync({ "deployment-result.json": new TextEncoder().encode("{}") }))
        : new Response(zipSync({ "deployment-result.json": new TextEncoder().encode(JSON.stringify(result)) }));
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "GET /repos/tester/lab/actions/runs/52": run,
      "GET /repos/tester/lab/actions/runs/52/jobs": { total_count: 0, jobs: [] },
      "GET /repos/tester/lab/actions/runs/52/artifacts": denyArtifactList
        ? { status: 403 } : { total_count: 1, artifacts: [artifact] },
      ["GET /repos/tester/lab/commits/" + revision + "/pulls"]: [],
    })[key];
  });
  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);
  const detail = async () => {
    const response = await request("deployments/52", undefined, "9");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return response.json();
  };
  const zipCalls = () => calls.filter(key => key.endsWith("/zip")).length;

  assert.equal((await detail()).reportError.code, "artifactUnavailable");
  corruptReport = false;
  assert.deepEqual((await detail()).results, [result]);
  assert.deepEqual((await detail()).results, [result]);
  assert.equal(zipCalls(), 2);

  denyArtifactList = true;
  assert.equal((await request("deployments/52", undefined, "9")).status, 403);
  denyArtifactList = false;
  artifact.expired = true;
  assert.deepEqual((await detail()).results, []);
  assert.equal(zipCalls(), 2);

  run.run_attempt = 2;
  artifact.expired = false;
  assert.deepEqual((await detail()).results, []);
  artifact.name = "deployment-node-2";
  artifact.id = 32;
  result.state = "missing_env";
  run.status = "in_progress";
  assert.deepEqual((await detail()).results, [result]);
  assert.deepEqual((await detail()).results, [result]);
  assert.equal(zipCalls(), 4);
  run.status = "completed";
  assert.deepEqual((await detail()).results, [result]);
  assert.deepEqual((await detail()).results, [result]);
  assert.equal(zipCalls(), 5);
  assert.equal(calls.filter(key => key.endsWith("/runs/52/artifacts")).length, 10);
});

test("deployment history confirms a verified host when the workflow omitted its outcome artifact", async (t) => {
  mockProjectCache(t);
  const revision = "a".repeat(40);
  const result = { host: "node", revision, observedAt: "2026-12-02T08:21:04Z", state: "verified", environmentFiles: [] };
  const run = {
    id: 52, head_sha: revision, status: "completed", conclusion: "success", run_attempt: 1,
    path: ".github/workflows/deploy.yml", created_at: "2026-12-02T08:20:00Z",
    run_started_at: "2026-12-02T08:20:00Z", display_title: "Example deployment",
  };
  const jobs = [{ id: 1, name: "Deploy Example", run_attempt: 1, started_at: "2026-12-02T08:21:00Z", conclusion: "success",
    steps: [{ name: "Deploy exact revision", conclusion: "success", number: 1 }],
  }, { id: 2, name: "Record deployment outcome", conclusion: "success" }];
  const artifacts = [{ id: 15, name: "deployment-node-1", expired: false }];
  const report = zipSync({ "deployment-result.json": new TextEncoder().encode(JSON.stringify(result)) });
  const calls = mockGitHub(t, key => ({
    "GET /repos/tester/lab": meta,
    "GET /repos/tester/lab/git/trees/main": tree,
    "POST /graphql": { data: { repository: { pullRequests: { nodes: [] } } } },
    "GET /repos/tester/lab/actions/artifacts": { total_count: 0, artifacts: [] },
    "GET /repos/tester/lab/actions/workflows/deploy.yml/runs": { workflow_runs: [run] },
    "GET /repos/tester/lab/actions/runs/52": run,
    "GET /repos/tester/lab/actions/runs/52/artifacts": { total_count: artifacts.length, artifacts },
    "GET /repos/tester/lab/actions/runs/52/jobs": { total_count: jobs.length, jobs },
    "GET /repos/tester/lab/actions/artifacts/15/zip": new Response(report),
    ["GET /repos/tester/lab/commits/" + revision + "/pulls"]: [],
  })[key]);
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const history = async () => (await (await request("deployments", undefined, "9")).json()).runs[0].outcome;
  const detail = async () => (await request("deployments/52", undefined, "9")).json();

  assert.equal(await history(), "verified");
  assert.equal(await history(), "verified");
  assert.equal(calls.filter(key => key.endsWith("/runs/52/jobs")).length, 1);
  const verified = await detail();
  assert.deepEqual(verified.results, [result]);
  assert.equal(verified.outcome, "verified");

  run.run_attempt++;
  run.run_started_at = "2026-12-02T09:00:00Z";
  assert.equal(await history(), "workflow_complete");
  assert.equal((await detail()).outcome, "workflow_complete");

  jobs[0].started_at = "2026-12-02T09:01:00Z";
  jobs[0].run_attempt = 2;
  jobs[0].steps[0].conclusion = "skipped";
  jobs[0].steps.push({ name: "Deployment pending environment configuration", conclusion: "success", number: 2 });
  assert.equal(await history(), "missing_env");
  assert.equal((await detail()).outcome, "missing_env");
});

test("a server with a reused ID ignores and rejects results from its previous registration", async (t) => {
  const older = "a".repeat(40);
  const current = "b".repeat(40);
  const newerFile = "// homelab-enrollment: " + current + "\n\npackage homelab\n";
  const olderFile = newerFile.replace(current, older);
  const oldRun = {
    id: 10, path: ".github/workflows/host-lifecycle.yml", head_branch: "main", head_sha: older,
    display_title: "bootstrap · node", status: "completed", conclusion: "success", run_attempt: 1,
  };
  const result = {
    host: "node", revision: older, state: "bootstrapped", recipient: "age1example",
  };
  const calls = mockGitHub(t, (key, body, url) => {
    key = decodeURIComponent(key);
    if (key.endsWith("/contents/config/node.cue")) {
      const text = url.searchParams.get("ref") === older ? olderFile : newerFile;
      return { type: "file", encoding: "base64", content: Buffer.from(text).toString("base64") };
    }
    if (key === "POST /graphql") {
      assert.match(body.query, new RegExp(older + ":config/node.cue"));
      return { data: { repository: { r0: { text: olderFile } } } };
    }
    if (key.endsWith("/artifacts/15/zip"))
      return new Response(zipSync({ "host-result.json": new TextEncoder().encode(JSON.stringify(result)) }));
    return ({
      "GET /repos/tester/lab": meta,
      "GET /repos/tester/lab/git/trees/main": tree,
      "GET /repos/tester/lab/git/ref/heads/main": { object: { sha: current } },
      "GET /repos/tester/lab/environments/production/variables": { total_count: 0, variables: [] },
      "GET /repos/tester/lab/actions/workflows/host-lifecycle.yml/runs": { workflow_runs: [oldRun] },
      "GET /repos/tester/lab/actions/runs/10": oldRun,
      "GET /repos/tester/lab/actions/runs/10/artifacts": { artifacts: [{ name: "host-result-1", id: 15, expired: false }] },
    })[key];
  });
  const request = await browser();
  await request("projects/bind", { name: "tester/lab" });
  const host = await (await request("hosts/node", undefined, "9")).json();
  assert.deepEqual(host.runs, []);
  assert.equal(host.ready, false);
  const finish = await request("hosts/node/finish", { revision: current, run: 10, operation: "bootstrap" }, "9");
  assert.equal(finish.status, 409);
  assert.equal((await finish.json()).code, "staleHostRun");
  assert.ok(calls.every(key => !key.startsWith("DELETE") && !key.startsWith("POST /repos")));
});

test("automated tunnel setup provisions Cloudflare Tunnel, VPC Service, Worker binding/secret, and dispatches encrypted host setup", async (t) => {
  const { Decrypter, armor, generateX25519Identity, identityToRecipient } = await import("age-encryption");
  const identity = await generateX25519Identity();
  const recipient = await identityToRecipient(identity);
  const revision = "a".repeat(40);
  const accountId = "0123456789abcdef0123456789abcdef";
  const apiToken = "cf-one-time-token-for-unit-test";
  const tunnelToken = "eyJhIjoiMDEyMzQ1Njc4OSIsInQiOiJ0dW5uZWwtMSIsInMiOiJzZWNyZXQifQ==";
  const workflow = ".github/workflows/host-lifecycle.yml";
  let starterSupportsTunnel = true;
  let storedSecret = null;
  let patchedSettings = null;
  let dispatchedPayload = null;

  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const parsed = new URL(url);
    const method = options.method ?? "GET";
    const key = method + " " + parsed.pathname;
    const json = (data, status = 200) => {
      const response = Response.json(data, { status });
      Object.defineProperty(response, "url", { value: String(url) });
      return response;
    };

    if (parsed.hostname === "api.cloudflare.com") {
      assert.equal(new Headers(options.headers).get("Authorization"), `Bearer ${apiToken}`);
      if (key === `GET /client/v4/accounts/${accountId}/cfd_tunnel`) {
        assert.equal(parsed.searchParams.get("name"), "homelab-env-9-demo");
        return json({ success: true, result: [] });
      }
      if (key === `POST /client/v4/accounts/${accountId}/cfd_tunnel`) {
        assert.deepEqual(JSON.parse(options.body), { name: "homelab-env-9-demo", config_src: "cloudflare" });
        return json({ success: true, result: { id: "tun-123", name: "homelab-env-9-demo", token: tunnelToken } });
      }
      if (key === `GET /client/v4/accounts/${accountId}/connectivity/directory/services`) {
        return json({ success: true, result: [] });
      }
      if (key === `POST /client/v4/accounts/${accountId}/connectivity/directory/services`) {
        assert.deepEqual(JSON.parse(options.body), {
          name: "homelab-env-9-demo",
          type: "http",
          http_port: 9786,
          host: { ipv4: "127.0.0.1", network: { tunnel_id: "tun-123" } },
        });
        return json({ success: true, result: { service_id: "svc-456", name: "homelab-env-9-demo" } });
      }
      if (key === `GET /client/v4/accounts/${accountId}/workers/scripts/${manifest.name}/settings`) {
        return json({
          success: true,
          result: {
            bindings: [
              { name: "ASSETS", type: "assets" },
              { name: "SESSION_SECRET", type: "secret_text" },
              { name: "HOMELAB_ENV_9_OTHER", type: "vpc_service", service_id: "svc-other" },
            ],
          },
        });
      }
      if (key === `PATCH /client/v4/accounts/${accountId}/workers/scripts/${manifest.name}/settings`) {
        assert.ok(options.body instanceof FormData);
        patchedSettings = JSON.parse(options.body.get("settings"));
        return json({ success: true, result: patchedSettings });
      }
      if (key === `PUT /client/v4/accounts/${accountId}/workers/scripts/${manifest.name}/secrets`) {
        storedSecret = JSON.parse(options.body);
        return json({ success: true, result: { name: storedSecret.name, type: "secret_text" } });
      }
      assert.fail("Unexpected Cloudflare request: " + key);
    }

    if (key === "GET /repos/tester/lab") return json({ ...meta, permissions: { push: true } });
    if (key === "GET /repos/tester/lab/git/trees/main") return json(tree);
    if (key === "GET /repos/tester/lab/git/ref/heads%2Fmain") return json({ object: { sha: revision } });
    if (key === "GET /repos/tester/lab/contents/" + encodeURIComponent(workflow)) {
      return json({
        type: "file",
        encoding: "base64",
        content: Buffer.from(starterSupportsTunnel ? "setup-tunnel" : "read-environment").toString("base64"),
      });
    }
    if (key === "GET /repos/tester/lab/environments/production/variables") {
      return json({ total_count: 1, variables: [{ name: "HOMELAB_DEMO_ENV_RECIPIENT", value: recipient }] });
    }
    if (key === "POST /repos/tester/lab/actions/workflows/host-lifecycle.yml/dispatches") {
      const body = JSON.parse(options.body);
      assert.equal(body.ref, "main");
      assert.equal(body.inputs.host, "demo");
      assert.equal(body.inputs.revision, revision);
      assert.equal(body.inputs.operation, "setup-tunnel");
      dispatchedPayload = body.inputs.payload;
      return json({ workflow_run_id: 99 });
    }
    assert.fail("Unexpected GitHub request: " + key);
  });

  const request = await browser();
  assert.equal((await request("projects/bind", { name: "tester/lab" })).status, 200);

  starterSupportsTunnel = false;
  const unsupported = await request("hosts/demo/tunnel/setup", { revision, accountId, apiToken }, "9");
  assert.equal(unsupported.status, 409);
  assert.equal((await unsupported.json()).code, "tunnelSetupRequiresStarter");

  starterSupportsTunnel = true;
  const response = await request("hosts/demo/tunnel/setup", { revision, accountId, apiToken }, "9");
  const body = await response.json();
  assert.equal(response.status, 202, JSON.stringify(body));
  assert.equal(body.id, 99);
  assert.equal(body.bindingName, "HOMELAB_ENV_9_DEMO");
  assert.equal(body.tokenSecretName, "HOMELAB_ENV_TOKEN_9_DEMO");
  assert.equal("readerToken" in body, false);
  assert.equal("tunnelToken" in body, false);

  assert.deepEqual(patchedSettings, {
    bindings: [
      { name: "ASSETS", type: "assets" },
      { name: "HOMELAB_ENV_9_OTHER", type: "vpc_service", service_id: "svc-other" },
      { name: "HOMELAB_ENV_9_DEMO", type: "vpc_service", service_id: "svc-456" },
    ],
    keep_bindings: ["secret_text", "secret_key"],
  });
  assert.equal(storedSecret.name, "HOMELAB_ENV_TOKEN_9_DEMO");
  assert.equal(storedSecret.type, "secret_text");
  assert.match(storedSecret.text, /^[0-9a-f]{64}$/);

  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  const decrypted = JSON.parse(await decrypter.decrypt(armor.decode(dispatchedPayload), "text"));
  assert.equal(decrypted.host, "demo");
  assert.equal(decrypted.revision, revision);
  assert.equal(decrypted.readerToken, storedSecret.text);
  assert.equal(decrypted.tunnelToken, tunnelToken);
  assert.ok(decrypted.expiresAt > Math.floor(Date.now() / 1000));
});
