import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import app from "../worker/index.ts";
import { createSession, selectProject } from "../worker/session.ts";
import { diagnoseDeployment } from "../worker/deployment-diagnostics.ts";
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

test("deployment diagnosis identifies emitted errors, preserves evidence and skips runner commands", () => {
  const disk = "insufficient disk space: 123 KiB available, need 456 KiB";
  const log = [
    "##[group]Run bash deploy.sh",
    "No GHCR credential is available.",
    "##[endgroup]",
    '  echo "::error::No GHCR credential is available."',
    "2026-12-01T10:12:13.125Z \x1b[31m##[error]" + disk + "\x1b[0m",
    "##[error]Process completed with exit code 1.",
  ].join("\r\n");
  assert.deepEqual(diagnoseDeployment(log, "failure"), { reason: "diskSpace", evidence: disk });
  for (const [line, reason] of [
    ["ssh: connect to host web.example port 22: Connection refused", "sshRefused"],
    ["ssh: connect to host web.example port 22: Connection timed out", "sshUnreachable"],
    ["Error response from daemon: Bind for 0.0.0.0:8080 failed: port is already allocated", "portInUse"],
    ["Error response from daemon: manifest for example/web:2 not found: manifest unknown", "imageManifest"],
    ["dependency failed to start: container demo-web-1 is unhealthy", "containerUnhealthy"],
  ]) assert.deepEqual(diagnoseDeployment(line, "failure"), { reason, evidence: line });
  assert.deepEqual(diagnoseDeployment("::error file=app.cue::unexpected field", "failure"),
    { reason: "deploymentFailed", evidence: "unexpected field" });
  assert.deepEqual(diagnoseDeployment("##[error]Process completed with exit code 1.", "timed_out"),
    { reason: "deploymentTimeout", evidence: undefined });
  assert.deepEqual(diagnoseDeployment(log, "success"), {});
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
