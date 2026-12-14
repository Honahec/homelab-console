import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Hono } from "hono";
import app from "../worker/index.ts";
import { createCliToken, createSession, safeReturnPath } from "../worker/session.ts";

const origin = "https://console.example";
const env = { SESSION_SECRET: "unit-test-session-secret-32-characters" };
const login = new Hono().get("/", async (c) => {
  await createSession(c, { login: "tester", token: "gh-user-token" }, 3600);
  return c.text("");
});

function pkceChallenge(verifier) {
  return createHash("sha256").update(verifier).digest("base64url");
}

const meta = {
  visibility: "private",
  default_branch: "main",
  name: "lab",
  full_name: "tester/lab",
  owner: { login: "tester" },
  id: 9,
  permissions: { push: true },
};
const tree = {
  tree: [
    "cue.mod/module.cue",
    "homelab-schema.cue",
    "homelab-outputs.cue",
    "config/00-package.cue",
    ".github/workflows/deploy.yml",
    ".github/workflows/validate.yml",
    ".github/workflows/host-lifecycle.yml",
  ].map((path) => ({ type: "blob", path })),
};

function mockGitHub(t, handle) {
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const key = (options.method ?? "GET") + " " + new URL(url).pathname;
    const result = await handle(key, options.body && JSON.parse(options.body), new URL(url));
    assert.notEqual(result, undefined, "unmocked GitHub request: " + key);
    const response =
      result instanceof Response
        ? result
        : Response.json(result, { status: typeof result.status === "number" ? result.status : 200 });
    Object.defineProperty(response, "url", { value: String(url) });
    return response;
  });
}

test("CLI PKCE authorization exchanges browser-approved code for a Bearer session", async (t) => {
  const cookie = (await login.request(origin, {}, env)).headers.get("set-cookie").split(";")[0];
  const verifier = "verifier-abcdefghijklmnopqrstuvwxyz-0123456789-ABCDEFGHI";
  const challenge = pkceChallenge(verifier);
  const state = "state-0123456789abcdef";

  // 1. Cookie POST without Origin is still rejected (CSRF protection intact).
  const badOrigin = await app.request(
    origin + "/api/auth/cli/approve",
    {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ codeChallenge: challenge, state }),
    },
    env,
  );
  assert.equal(badOrigin.status, 403);

  // 2. Browser approves CLI login.
  const approved = await app.request(
    origin + "/api/auth/cli/approve",
    {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ codeChallenge: challenge, state }),
    },
    env,
  );
  assert.equal(approved.status, 200);
  const { code, login: approvedLogin } = await approved.json();
  assert.equal(approvedLogin, "tester");
  assert.ok(typeof code === "string" && code.length > 40);

  // 3. Wrong PKCE verifier is rejected.
  const wrongVerifier = await app.request(
    origin + "/api/auth/cli/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, codeVerifier: verifier + "X", state }),
    },
    env,
  );
  assert.equal(wrongVerifier.status, 401);
  assert.equal((await wrongVerifier.json()).code, "invalidCliCode");

  // 4. Wrong state is rejected.
  const wrongState = await app.request(
    origin + "/api/auth/cli/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, codeVerifier: verifier, state: state + "x" }),
    },
    env,
  );
  assert.equal(wrongState.status, 401);

  // 5. Valid PKCE exchange returns Bearer token without Origin header.
  const exchanged = await app.request(
    origin + "/api/auth/cli/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, codeVerifier: verifier, state }),
    },
    env,
  );
  assert.equal(exchanged.status, 200);
  const { token, login: tokenLogin, expiresAt } = await exchanged.json();
  assert.equal(tokenLogin, "tester");
  assert.ok(token);
  assert.ok(Date.parse(expiresAt) > Date.now());

  // 6. CLI Bearer token cannot approve new CLI codes (browser session required).
  const reApprove = await app.request(
    origin + "/api/auth/cli/approve",
    {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ codeChallenge: challenge, state }),
    },
    env,
  );
  assert.equal(reApprove.status, 403);
  assert.equal((await reApprove.json()).code, "browserSessionRequired");

  // 7. Using cli_code directly as Bearer token is rejected (token kind separation).
  const codeAsBearer = await app.request(
    origin + "/api/session",
    { headers: { Authorization: "Bearer " + code } },
    env,
  );
  assert.equal(codeAsBearer.status, 200);
  assert.equal((await codeAsBearer.json()).login, null);

  // 8. Valid Bearer token works on /api/session, /api/projects/resolve, and project-scoped routes.
  const sessionResp = await app.request(
    origin + "/api/session",
    { headers: { Authorization: "Bearer " + token } },
    env,
  );
  assert.equal(sessionResp.status, 200);
  const sessionBody = await sessionResp.json();
  assert.equal(sessionBody.login, "tester");
  assert.equal(sessionBody.authMode, "bearer");
  assert.ok(sessionBody.expiresAt);

  mockGitHub(t, (key) => {
    if (key === "GET /repos/tester/lab") return meta;
    if (key === "GET /repositories/9") return meta;
    if (key === "GET /repos/tester/lab/git/trees/main") return tree;
    if (key === "GET /repos/tester/lab/pulls") return [];
  });

  const resolved = await app.request(
    origin + "/api/projects/resolve?name=tester%2Flab",
    { headers: { Authorization: "Bearer " + token } },
    env,
  );
  assert.equal(resolved.status, 200);
  assert.deepEqual(await resolved.json(), {
    id: "9",
    name: "tester/lab",
    defaultBranch: "main",
    canWrite: true,
  });

  // Missing X-Homelab-Project returns 400 projectRequired.
  const missingProject = await app.request(
    origin + "/api/changes",
    { headers: { Authorization: "Bearer " + token } },
    env,
  );
  assert.equal(missingProject.status, 400);
  assert.equal((await missingProject.json()).code, "projectRequired");

  // Accepts owner/repo in X-Homelab-Project.
  const byName = await app.request(
    origin + "/api/changes",
    { headers: { Authorization: "Bearer " + token, "X-Homelab-Project": "tester/lab" } },
    env,
  );
  assert.equal(byName.status, 200);
  assert.deepEqual(await byName.json(), { changes: [] });

  // Also accepts numeric ID in X-Homelab-Project.
  const byId = await app.request(
    origin + "/api/changes",
    { headers: { Authorization: "Bearer " + token, "X-Homelab-Project": "9" } },
    env,
  );
  assert.equal(byId.status, 200);
  assert.deepEqual(await byId.json(), { changes: [] });
});

test("safeReturnPath rejects external or protocol-relative redirects", () => {
  assert.equal(safeReturnPath("/?cli_auth=1&state=abc"), "/?cli_auth=1&state=abc");
  assert.equal(safeReturnPath("//evil.example/steal"), undefined);
  assert.equal(safeReturnPath("https://evil.example/"), undefined);
  assert.equal(safeReturnPath("/\\evil.example"), undefined);
  assert.equal(safeReturnPath(undefined), undefined);
});

test("sessions transparently refresh near-expiry GitHub tokens for both browser cookies and CLI Bearer tokens", async (t) => {
  const oauthEnv = {
    ...env,
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: "client-secret",
  };
  const now = Math.floor(Date.now() / 1000);
  const seedLogin = new Hono().get("/", async (c) => {
    await createSession(
      c,
      {
        login: "tester",
        token: "ghu_old_access",
        accessExp: now + 120, // within 15m refresh lead window
        refreshToken: "ghr_initial_refresh",
      },
      60 * 60 * 24 * 30,
    );
    return c.text("");
  });
  const cookie = (await seedLogin.request(origin, {}, oauthEnv)).headers.get("set-cookie").split(";")[0];

  let refreshCalls = 0;
  let lastAuthHeader = "";
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const u = new URL(url);
    if (u.href === "https://github.com/login/oauth/access_token") {
      refreshCalls++;
      return Response.json({
        access_token: "ghu_fresh_access_" + refreshCalls,
        expires_in: 28800,
        refresh_token: "ghr_rotated_refresh_" + refreshCalls,
        refresh_token_expires_in: 15897600,
      });
    }
    lastAuthHeader = new Headers(options.headers).get("authorization") ?? "";
    if (u.pathname === "/repos/tester/lab") return Response.json(meta);
    if (u.pathname === "/repos/tester/lab/pulls") return Response.json([]);
    throw new Error("unexpected fetch: " + u.href);
  });

  // 1. Browser cookie request transparently refreshes and emits Set-Cookie with new session.
  const sessResp = await app.request(origin + "/api/session", { headers: { Cookie: cookie } }, oauthEnv);
  assert.equal(sessResp.status, 200);
  const renewedCookie = sessResp.headers.get("set-cookie");
  assert.ok(renewedCookie && renewedCookie.includes("homelab_session="));
  assert.equal(refreshCalls, 1);

  // 2. Approve CLI code from a near-expiry browser session -> Bearer token inherits refresh token.
  const verifier = "verifier-refresh-test-0123456789-ABCDEFGHIJKLMNOPQRST";
  const challenge = pkceChallenge(verifier);
  const state = "state-refresh-0123456789";
  const approved = await app.request(
    origin + "/api/auth/cli/approve",
    {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ codeChallenge: challenge, state }),
    },
    oauthEnv,
  );
  // Approving already triggered refresh via middleware; now test explicit /api/auth/cli/refresh too.
  assert.equal(approved.status, 200);
  const { code } = await approved.json();
  const exchanged = await app.request(
    origin + "/api/auth/cli/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, codeVerifier: verifier, state }),
    },
    oauthEnv,
  );
  assert.equal(exchanged.status, 200);
  const { token: cliToken } = await exchanged.json();

  // 3. Explicit /api/auth/cli/refresh forces refresh and returns rotated token + header.
  const refreshedResp = await app.request(
    origin + "/api/auth/cli/refresh",
    {
      method: "POST",
      headers: { Authorization: "Bearer " + cliToken, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    oauthEnv,
  );
  assert.equal(refreshedResp.status, 200);
  const refreshedHeader = refreshedResp.headers.get("X-Homelab-Refreshed-Token");
  assert.ok(refreshedHeader && refreshedHeader.length > 40);
  const refreshedBody = await refreshedResp.json();
  assert.equal(refreshedBody.refreshed, true);
  assert.equal(refreshedBody.token, refreshedHeader);

  // 4. Subsequent request with the rotated token uses the refreshed GitHub access token.
  const changesResp = await app.request(
    origin + "/api/changes",
    { headers: { Authorization: "Bearer " + refreshedBody.token, "X-Homelab-Project": "tester/lab" } },
    oauthEnv,
  );
  assert.equal(changesResp.status, 200);
  assert.ok(lastAuthHeader.includes("ghu_fresh_access_"));
});

test("GET /api/config?revision=<sha> reads historical CUE snapshot while rejecting malformed SHAs", async (t) => {
  const { token } = await createCliToken(env, { login: "tester", token: "gh-user-token" }, 3600);
  const mainSha = "a".repeat(40);
  const oldSha = "1".repeat(40);
  const seenRefs = [];

  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname);
    if (path === "/repos/tester/lab") return Response.json(meta);
    if (path === "/repos/tester/lab/git/ref/heads/main") {
      return Response.json({ object: { sha: mainSha } });
    }
    if (path === "/repos/tester/lab/contents/config") {
      const ref = u.searchParams.get("ref");
      seenRefs.push(ref);
      return Response.json([{ name: "demo.cue", path: "config/demo.cue", type: "file" }]);
    }
    if (path === "/repos/tester/lab/contents/cue.mod/module.cue") {
      return Response.json({ type: "file", encoding: "base64", content: Buffer.from('module: "example.com/lab"\n').toString("base64") });
    }
    if (path === "/repos/tester/lab/contents/config/demo.cue") {
      const ref = u.searchParams.get("ref");
      const content = ref === oldSha ? "package homelab // old\n" : "package homelab // main\n";
      return Response.json({ type: "file", encoding: "base64", content: Buffer.from(content).toString("base64") });
    }
    throw new Error("unexpected fetch: " + u.href);
  });

  const hist = await app.request(
    origin + "/api/config?revision=" + oldSha,
    { headers: { Authorization: "Bearer " + token, "X-Homelab-Project": "tester/lab" } },
    env,
  );
  assert.equal(hist.status, 200);
  const body = await hist.json();
  assert.equal(body.revision, oldSha);
  assert.equal(body.files["config/demo.cue"], "package homelab // old\n");
  assert.deepEqual(seenRefs, [oldSha]);

  const bad = await app.request(
    origin + "/api/config?revision=not-a-sha",
    { headers: { Authorization: "Bearer " + token, "X-Homelab-Project": "tester/lab" } },
    env,
  );
  assert.equal(bad.status, 400);
});
