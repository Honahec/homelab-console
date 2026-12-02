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
    [
      "Error response from daemon: Bind for 0.0.0.0:8080 failed: port is already allocated",
      "portInUse",
    ],
    [
      "Error response from daemon: manifest for example/web:2 not found: manifest unknown",
      "imageManifest",
    ],
    ["dependency failed to start: container demo-web-1 is unhealthy", "containerUnhealthy"],
  ])
    assert.deepEqual(diagnoseDeployment(line, "failure"), { reason, evidence: line });
  assert.deepEqual(diagnoseDeployment("::error file=app.cue::unexpected field", "failure"), {
    reason: "deploymentFailed",
    evidence: "unexpected field",
  });
  assert.deepEqual(
    diagnoseDeployment("##[error]Process completed with exit code 1.", "timed_out"),
    { reason: "deploymentTimeout", evidence: undefined },
  );
  assert.deepEqual(diagnoseDeployment(log, "success"), {});
});

test("verified project receives sanitized errors, and revoked access prevents reading history", async (t) => {
  const env = {
    SESSION_SECRET: "example-session-secret-for-test-only",
    OBSERVABILITY_ACCOUNT_ID: "a".repeat(32),
    OBSERVABILITY_API_TOKEN: "example-read-credential",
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
  let cloudflareDenied = false;
  let rows = [];
  let spanRows = [];
  const queries = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (new URL(url).hostname === "api.cloudflare.com") {
      const body = JSON.parse(options.body);
      queries.push(body);
      if (cloudflareDenied) return Response.json({ success: false }, { status: 403 });
      const filters = body.parameters.filters;
      assert.ok(
        filters.some((f) => f.key === "$metadata.service" && f.value === "homelab-console"),
      );
      const spans = filters.some((f) => f.key === "$metadata.traceId");
      if (!spans) assert.ok(filters.some((f) => f.key === "project" && f.value === "17"));
      return Response.json({
        success: true,
        result: { events: { events: spans ? spanRows : rows } },
      });
    }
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
  const entries = emitted;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].requestId, failure.headers.get("x-request-id"));
  assert.equal(entries[0].route, "/api/deployments/:id");
  assert.equal(entries[0].run, 45);
  assert.equal(entries[0].permissions, "actions=read");
  const { event, ...expected } = entries[0];
  assert.equal(event, "console.operation");
  const metadata = {
    id: "cursor-example",
    service: "homelab-console",
    traceId: "trace-example",
    spanId: "root",
  };
  rows = [
    { source: entries[0], $metadata: metadata },
    { source: { ...entries[0], project: "18" }, $metadata: metadata },
  ];
  const history = await call("operations?failed=1&before=previous-id");
  assert.equal(history.headers.get("cache-control"), "no-store");
  assert.deepEqual((await history.json()).entries, [JSON.parse(JSON.stringify(expected))]);
  assert.equal(queries.at(-1).offset, "previous-id");
  assert.ok(
    queries
      .at(-1)
      .parameters.filters.some((f) => f.kind === "group" && f.filterCombination === "or"),
  );
  const tracePath = "operations/" + expected.requestId + "/trace";
  spanRows = [
    ["root", "upstream"],
    ["child", "root"],
    ["sibling", "upstream"],
  ].map(([id, parent]) => ({
    $metadata: { ...metadata, spanId: id, parentSpanId: parent, spanName: "fetch", duration: 2 },
    source: { secret: "private-detail" },
  }));
  spanRows[0].source = {
    attributes: {
      http: { request: { method: "GET" } },
      "url.path": "/api/deployments/45?token=private-detail",
    },
  };
  delete spanRows[1].$metadata.duration;
  Object.assign(spanRows[1].$metadata, {
    startTimeNs: "1796151100000000000",
    endTimeNs: "1796151100549000000",
  });
  spanRows[1].source = {
    "url.full":
      "https://user:private-detail@api.example/repos/example/lab?token=private-detail#private-detail",
    "http.request.method": "GET",
    "http.response.status_code": 503,
    "cloudflare.colo": "SIN",
    "http.request.header.authorization": "private-detail",
  };
  spanRows[1].source = JSON.stringify(spanRows[1].source);
  const trace = await (await call(tracePath)).json();
  assert.deepEqual(
    trace.spans.map((s) => s.id),
    ["root", "child"],
  );
  assert.equal(trace.spans[0].destination, "/api/deployments/45");
  assert.equal(trace.spans[0].httpStatus, 403);
  assert.deepEqual(trace.spans[1], {
    id: "child",
    parentId: "root",
    name: "fetch",
    service: "homelab-console",
    method: "GET",
    destination: "api.example/repos/example/lab",
    startMs: 1796151100000,
    durationMs: 549,
    httpStatus: 503,
    attributes: { "cloudflare.colo": "SIN" },
  });
  assert.doesNotMatch(JSON.stringify(trace), /private-detail/);
  rows = [rows[1]];
  assert.deepEqual((await (await call(tracePath)).json()).spans, []);
  cloudflareDenied = true;
  assert.equal((await (await call("operations")).json()).code, "observabilityDenied");
  delete env.OBSERVABILITY_API_TOKEN;
  assert.equal((await (await call("operations")).json()).code, "observabilitySetup");
  const previous = queries.length;
  revoked = true;
  assert.equal((await call("operations")).status, 403);
  assert.equal((await call(tracePath)).status, 403);
  assert.equal(queries.length, previous);
  assert.doesNotMatch(
    JSON.stringify(emitted),
    /secret-token|secret-query|private-detail|homelab_session|example-read-credential/,
  );
});
