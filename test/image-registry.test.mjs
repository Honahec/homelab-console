import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveLatestImage } from "../worker/image-registry.ts";

const digest = "sha256:" + "0123456789abcdef".repeat(4);

for (const [name, repo, authHost, registry] of [
  ["postgres", "library/postgres", "auth.docker.io", "registry-1.docker.io"],
  ["docker.io/example/api", "example/api", "auth.docker.io", "registry-1.docker.io"],
  ["ghcr.io/example/api", "example/api", "ghcr.io", "ghcr.io"],
]) {
  test("pin the manifest or index for " + name, async () => {
    const calls = [];
    const pinned = await resolveLatestImage(name + ":latest", async (url, init) => {
      calls.push({ url: new URL(url), init });
      return calls.length === 1
        ? Response.json({ token: "example" })
        : new Response(null, { headers: { "Docker-Content-Digest": digest } });
    });
    assert.equal(pinned, name + "@" + digest);
    assert.equal(calls.length, 2);
    for (const { init } of calls) assert.equal(init.redirect, "manual");
    assert.equal(calls[0].url.hostname, authHost);
    assert.equal(calls[0].url.searchParams.get("scope"), "repository:" + repo + ":pull");
    assert.equal(calls[1].url.href, "https://" + registry + "/v2/" + repo + "/manifests/latest");
    assert.equal(calls[1].init.method, "HEAD");
    assert.match(calls[1].init.headers.Accept, /image.index/);
    assert.match(calls[1].init.headers.Accept, /manifest.list/);
    assert.equal(calls[1].init.headers.Authorization, "Bearer example");
  });
}

test("invalid or unsupported references never trigger registry requests", async () => {
  let requests = 0;
  for (const source of [
    "registry.example.com/demo:latest",
    "localhost:5000/demo:latest",
    "ghcr.io/../demo:latest",
    "postgres:15",
  ]) {
    await assert.rejects(
      resolveLatestImage(source, () => {
        requests++;
      }),
      { status: 400 },
    );
  }
  assert.equal(requests, 0);
});

test("lookup fails when the manifest is unavailable or lacks a complete digest", async () => {
  for (const [response, code] of [
    [new Response(null, { status: 404 }), "publicImageUnavailable"],
    [new Response(null, { status: 429 }), "imageRegistryRateLimit"],
    [Response.redirect("https://registry.example.com/manifest"), "imageRegistryUnavailable"],
    [
      new Response(null, { headers: { "Docker-Content-Digest": "sha256:1234" } }),
      "imageRegistryUnavailable",
    ],
  ]) {
    await assert.rejects(
      resolveLatestImage("postgres:latest", async (_, init) =>
        init.method === "HEAD" ? response : Response.json({ token: "example" }),
      ),
      { code },
    );
  }
});
