import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import app from "../worker/index.ts";
import { createSession } from "../worker/session.ts";

const origin = "https://console.example";
const env = { SESSION_SECRET: "unit-test-session-secret-32-characters" };
const login = new Hono().get("/", async (c) => {
  await createSession(c, { login: "tester", token: "test-only" }, 3600);
  return c.text("");
});

async function browser() {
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
      env,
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
    const key = options.method + " " + new URL(url).pathname;
    calls.push(key);
    const result = handle(key, options.body && JSON.parse(options.body));
    assert.notEqual(result, undefined, key);
    return Response.json(result, { status: result.status ?? 200 });
  });
  return calls;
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
      for (const path of paths) assert.ok(files.includes(path), path);
      assert.deepEqual(files.filter((path) => path.startsWith("config/")).sort(), [
        "config/outputs.cue",
        "config/schema.cue",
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
