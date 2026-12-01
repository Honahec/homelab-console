import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import app from "../worker/index.ts";
import { createSession, selectProject } from "../worker/session.ts";
import { deploymentFailure } from "../worker/deployment-diagnostics.ts";
import { githubDenial } from "../worker/github-diagnostics.ts";

test("permission alternatives are preserved and rate limits take precedence", () => {
  const headers = new Headers({
    "x-accepted-github-permissions": "actions=read,contents=read; checks=write",
  });
  assert.equal(
    githubDenial(403, headers, "").values.permissions,
    "actions=read + contents=read / checks=write",
  );
  headers.set("retry-after", "60");
  assert.equal(githubDenial(403, headers, "").code, "githubRateLimit");
  assert.equal(githubDenial(404, headers, "", "actions=read"), undefined);
});

test("deployment diagnosis recognizes emitted errors and ignores echoed shell commands", () => {
  const message = "No GHCR credential is available.";
  assert.equal(deploymentFailure('  echo "::error::' + message + '"'), undefined);
  assert.equal(
    deploymentFailure("2026-12-01T10:12:13.125Z ##[error]" + message),
    "ghcrCredentials",
  );
  assert.equal(
    deploymentFailure("insufficient disk space: 123 KiB available, need 456 KiB"),
    "diskSpace",
  );
});

test("verified project receives sanitized errors, and revoked access prevents reading history", async (t) => {
  const entries = [];
  const env = {
    SESSION_SECRET: "example-session-secret-for-test-only",
    OPERATIONS: {
      getByName(id) {
        assert.equal(id, "17");
        return {
          fetch(_url, init) {
            if (!init) return Response.json({ entries, next: null });
            entries.push(JSON.parse(init.body));
            return new Response(null, { status: 204 });
          },
        };
      },
    },
  };
  const login = new Hono().get("/", async (c) => {
    await createSession(c, { login: "example", token: "secret-token" }, 3600);
    await selectProject(c, { login: "example", name: "example/lab", id: "17", pending: false });
    return c.text("");
  });
  const cookies = (await login.request("/", {}, env)).headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const call = (path) =>
    app.request(
      "https://console.example/api/" + path,
      {
        headers: {
          Cookie: cookies,
          "X-Homelab-Project": "17",
        },
      },
      env,
    );
  let revoked = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (new URL(url).pathname === "/repos/example/lab" && !revoked)
      return Response.json({
        id: 17,
        visibility: "private",
        default_branch: "main",
        full_name: "example/lab",
        owner: { login: "example" },
        name: "lab",
      });
    return Response.json(
      { message: "private-detail" },
      { status: 403, headers: { "x-accepted-github-permissions": "actions=read" } },
    );
  });
  const emitted = [];
  t.mock.method(console, "info", (event) => emitted.push(event));
  t.mock.method(console, "error", (event) => emitted.push(event));
  const failure = await call("deployments/45?token=secret-query");
  assert.equal(failure.status, 403);
  assert.equal((await failure.json()).values.permissions, "actions=read");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].requestId, failure.headers.get("x-request-id"));
  assert.equal(entries[0].route, "/api/deployments/:id");
  assert.equal(entries[0].run, 45);
  assert.equal(entries[0].permissions, "actions=read");
  const history = await call("operations");
  assert.equal(history.headers.get("cache-control"), "no-store");
  assert.deepEqual((await history.json()).entries, entries);
  revoked = true;
  assert.equal((await call("operations")).status, 403);
  assert.equal(entries.length, 1);
  assert.doesNotMatch(
    JSON.stringify([entries, emitted]),
    /secret-token|secret-query|private-detail|homelab_session/,
  );
});
