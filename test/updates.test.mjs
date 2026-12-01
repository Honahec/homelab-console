import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import app from "../worker/index.ts";
import { changedFiles, updateSummary } from "../worker/updates.ts";
import { createSession } from "../worker/session.ts";
import manifest from "../package.json" with { type: "json" };
import { zipSync } from "fflate";
import { createHash } from "node:crypto";

const changelog =
  "# Changelog\n\n## v1.12.0\n\nFix.\n\n## v1.9.0\n\n- **Breaking:** Migrate first.\n";
test("checks every intervening stable version and skips older or prerelease builds", () => {
  const result = updateSummary(changelog, "v1.8.0");
  assert.deepEqual(
    result.releases.map((r) => r.tag),
    ["v1.12.0", "v1.9.0"],
  );
  assert.equal(result.breaking, true);
  assert.equal(updateSummary(changelog, "v1.10.0").breaking, false);
  assert.equal(updateSummary(changelog, "v2.0.0").releases.length, 0);
  assert.equal(updateSummary("## v2.0.0-rc.1\nTest\n## v1.0.0\nTest", "v0.9.0").latest, "v1.0.0");
});
test("private deployment notice covers skipped releases and never appears for console-only releases", () => {
  const entries = "## v1.3.0\n\n<!-- private-deployment-files: false -->\n\nUI\n" +
    "## v1.2.0\n\n<!-- private-deployment-files: true -->\n\nWorkflow change\n";
  assert.equal(updateSummary(entries, "v1.1.0").deploymentFiles, true);
  assert.equal(updateSummary(entries, "v1.2.0").deploymentFiles, false);
  assert.equal(updateSummary(entries, "v1.3.0").deploymentFiles, false);
  assert.equal(updateSummary(entries, "v1.1.0").releases[1].notes, "Workflow change");
});
const blob = (path, sha, mode = "100644") => ({ path, sha, mode, type: "blob" });
const map = (...entries) => new Map(entries.map((e) => [e.path, e]));
test("standalone updates preserve local files and workflows, and stop on conflicts", () => {
  const old = blob("script", "old", "100755");
  const updated = blob("script", "new", "100755");
  const workflow = blob(".github/workflows/check.yml", "workflow");
  assert.deepEqual(
    changedFiles(map(old), map(workflow, updated), map(old, blob("local", "keep"))),
    [{ path: "script", entry: updated }],
  );
  assert.deepEqual(changedFiles(map(old), map(), map(old)), [{ path: "script", entry: undefined }]);
  assert.throws(
    () => changedFiles(map(old), map(updated), map(blob("script", "custom"))),
    /script/,
  );
  assert.throws(() => changedFiles(map(), map(blob("a/b", "new")), map(blob("a", "local"))), /a/);
});

test("standalone upgrade requires a session, same origin, reviewed release and repository write access", async (t) => {
  const env = {
    SESSION_SECRET: "unit-test-session-secret-32-characters",
    CONSOLE_REPOSITORY: "operator/console",
    CONSOLE_BRANCH: "production",
  };
  const origin = "https://console.example";
  const login = new Hono().get("/", async (c) => {
    await createSession(c, { login: "tester", token: "test-only" }, 600);
    return c.text("");
  });
  const cookie = (await login.request(origin, {}, env)).headers.get("set-cookie").split(";")[0];
  const tag = "v99.0.0";
  const release = "f".repeat(40);
  const contents = JSON.stringify({ name: manifest.name, version: "99.0.0" });
  const guide = "AGENTS.md";
  const guideOid = createHash("sha1").update("blob 9\0" + guide).digest("hex");
  const oid = createHash("sha1")
    .update("blob " + Buffer.byteLength(contents) + "\0" + contents)
    .digest("hex");
  let allowed = false;
  const mutations = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const { pathname, hostname } = new URL(url);
    if (hostname === "raw.githubusercontent.com")
      return new Response("## " + tag + "\n- migration\n");
    if (hostname === "codeload.github.com")
      return new Response(
        zipSync({ ["homelab-console-" + release + "/package.json"]: Buffer.from(contents),
          ["homelab-console-" + release + "/CLAUDE.md"]: Buffer.from(guide) }),
      );
    const key = (opts.method ?? "GET") + " " + decodeURIComponent(pathname);
    if (key === "GET /repos/operator/console")
      return Response.json({ full_name: "operator/console", permissions: { push: allowed } });
    if (key.endsWith("/git/ref/heads/production"))
      return Response.json({ object: { sha: "local" } });
    if (key.endsWith("/contents/package.json"))
      return Response.json({
        type: "file",
        encoding: "base64",
        content: Buffer.from(JSON.stringify(manifest)).toString("base64"),
      });
    if (key.includes("/commits/")) {
      const ref = pathname.split("/").at(-1);
      return Response.json({
        sha: ref === tag ? release : ref,
        commit: { tree: { sha: ref + "-tree" } },
      });
    }
    if (key.includes("/git/trees/"))
      return Response.json({ tree: key.includes(release)
        ? [blob("package.json", oid), blob("CLAUDE.md", guideOid, "120000")]
        : [blob("package.json", "old")] });
    mutations.push({ key, body: JSON.parse(opts.body) });
    return Response.json({ sha: "new" });
  });
  const apply = (body, headers = {}) =>
    app.request(
      origin + "/api/console/update",
      {
        method: "POST",
        headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      },
      env,
    );
  const accepted = { tag, acknowledgeBreaking: true };
  assert.equal((await apply(accepted, { Cookie: "" })).status, 401);
  assert.equal((await apply(accepted, { Origin: "https://other.example" })).status, 403);
  assert.equal((await apply({ tag, acknowledgeBreaking: false })).status, 409);
  assert.equal((await apply({ ...accepted, tag: "v98.0.0" })).status, 409);
  assert.equal((await apply(accepted)).status, 403);
  assert.equal(mutations.length, 0);
  allowed = true;
  const result = await apply(accepted);
  assert.deepEqual(await result.json(), {
    commit: "https://github.com/operator/console/commit/new",
  });
  assert.deepEqual(
    mutations.map((m) => m.key),
    [
      "POST /repos/operator/console/git/trees",
      "POST /repos/operator/console/git/commits",
      "PATCH /repos/operator/console/git/refs/heads/production",
    ],
  );
  assert.equal(mutations[0].body.tree[0].content, contents);
  assert.deepEqual(mutations[0].body.tree[1], { path: "CLAUDE.md", type: "blob", mode: "120000", content: guide });
  assert.deepEqual(mutations[1].body.parents, ["local"]);
  assert.equal(mutations[2].body.force, false);
});

test("publisher installation advances only production to the reviewed tagged commit", async (t) => {
  const origin = "https://console.example";
  const env = {
    SESSION_SECRET: "unit-test-session-secret-32-characters",
    CONSOLE_REPOSITORY: "Honahec/homelab-console",
    CONSOLE_BRANCH: "production",
  };
  const login = new Hono().get("/", async (c) => {
    await createSession(c, { login: "maintainer", token: "test-only" }, 600);
    return c.text("");
  });
  const cookie = (await login.request(origin, {}, env)).headers.get("set-cookie").split(";")[0];
  const tag = "v99.0.0";
  const release = "a".repeat(40);
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const { pathname, hostname } = new URL(url);
    if (hostname === "raw.githubusercontent.com")
      return new Response("## " + tag + "\n- release\n");
    const path = decodeURIComponent(pathname);
    if (opts.method === "PATCH") {
      writes.push([path, JSON.parse(opts.body)]);
      return Response.json({ object: { sha: release } });
    }
    if (path.endsWith("/git/ref/heads/production"))
      return Response.json({ object: { sha: writes.length ? release : "old" } });
    if (path.endsWith("/contents/package.json"))
      return Response.json({
        type: "file",
        encoding: "base64",
        content: Buffer.from(JSON.stringify(writes.length ? { ...manifest, version: tag.slice(1) } : manifest)).toString("base64"),
      });
    if (path.endsWith("/commits/" + tag)) return Response.json({ sha: release });
    assert.equal(path, "/repos/Honahec/homelab-console");
    return Response.json({ full_name: env.CONSOLE_REPOSITORY, permissions: { push: true } });
  });
  const confirm = () =>
    app.request(
      origin + "/api/console/update",
      {
        method: "POST",
        headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ tag, acknowledgeBreaking: true }),
      },
      env,
    );
  for (const branch of ["main", "latest", ""]) {
    env.CONSOLE_BRANCH = branch;
    assert.equal((await confirm()).status, 409);
  }
  env.CONSOLE_BRANCH = "production";
  assert.equal((await confirm()).status, 200);
  assert.deepEqual(await (await confirm()).json(), { commit: "https://github.com/" + env.CONSOLE_REPOSITORY + "/commit/" + release });
  assert.deepEqual(writes, [
    ["/repos/Honahec/homelab-console/git/refs/heads/production", { sha: release, force: false }],
  ]);
});

test("console progress survives refresh and follows the target worker check on the exact branch commit", async (t) => {
  const env = {
    SESSION_SECRET: "unit-test-session-secret-32-characters",
    CONSOLE_REPOSITORY: "example/console",
    CONSOLE_BRANCH: "prod",
    CONSOLE_WORKER_NAME: "my-console",
  };
  const origin = "https://console.example";
  const login = new Hono().get("/", async (c) => {
    await createSession(c, { login: "tester", token: "test-only" }, 600);
    return c.text("");
  });
  const cookie = (await login.request(origin, {}, env)).headers.get("set-cookie").split(";")[0];
  const head = "a".repeat(40);
  const tag = "v99.0.0";
  const check = {
    head_sha: head,
    name: "Workers Builds: my-console",
    app: { id: 85455 },
    id: 5,
    status: "in_progress",
    conclusion: null,
    details_url: "https://dash.cloudflare.com/example/worker/build",
  };
  let version = tag.slice(1),
    checks = [],
    code = 200,
    githubReads = 0;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "raw.githubusercontent.com")
      return new Response("## " + tag + "\n- updated\n");
    assert.equal(opts.method, "GET");
    githubReads++;
    if (decodeURIComponent(pathname).endsWith("/git/ref/heads/prod"))
      return Response.json({ object: { sha: head } });
    if (pathname.endsWith("/contents/package.json")) {
      assert.equal(searchParams.get("ref"), head);
      return Response.json({
        type: "file",
        encoding: "base64",
        content: Buffer.from(JSON.stringify({ name: manifest.name, version })).toString("base64"),
      });
    }
    assert.equal(pathname, "/repos/example/console/commits/" + head + "/check-runs");
    assert.equal(searchParams.get("check_name"), check.name);
    assert.equal(searchParams.get("app_id"), "85455");
    return Response.json({ check_runs: checks }, { status: code });
  });
  const get = async (Cookie = cookie) =>
    (await app.request(origin + "/api/console/update", { headers: { Cookie } }, env)).json();
  assert.equal((await get("")).deployment, null);
  assert.equal(githubReads, 0);
  checks = [
    { ...check, name: "Workers Builds: another" },
    { ...check, head_sha: "other" },
    { ...check, app: { id: 1 } },
  ];
  assert.equal((await get()).deployment.state, "waiting");
  checks = [{ ...check, id: 3, status: "completed", conclusion: "failure" }, check];
  assert.deepEqual((await get()).deployment, {
    tag,
    commit: "https://github.com/example/console/commit/" + head,
    state: "building",
    details: check.details_url,
  });
  for (const [status, conclusion, state] of [
    ["queued", null, "queued"],
    ["completed", "success", "built"],
    ["completed", "failure", "failed"],
    ["completed", "cancelled", "cancelled"],
  ]) {
    checks = [{ ...check, status, conclusion }];
    assert.equal((await get()).deployment.state, state);
  }
  code = 403;
  assert.equal((await get()).deployment.state, "noAccess");
  code = 503;
  assert.equal((await get()).deployment.state, "unavailable");
  version = manifest.version;
  assert.equal((await get()).deployment, null);
});
