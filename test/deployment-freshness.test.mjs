import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../starter/.github/scripts/deployment-freshness.sh", import.meta.url),
);

test("superseded configurations skip deployment successfully and Git errors still fail", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "homelab-freshness-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet", "-b", "main");
  git("remote", "add", "origin", cwd);
  mkdirSync(join(cwd, "config"));
  function commit(path, content) {
    writeFileSync(join(cwd, path), content);
    git("add", path);
    git("-c", "user.name=Example", "-c", "user.email=dev@example.com", "commit", "-qm", path);
    return git("rev-parse", "HEAD");
  }
  const output = join(cwd, "outputs");
  function check(sha, targets = null) {
    writeFileSync(output, "");
    return spawnSync("bash", [script, JSON.stringify(targets)], {
      cwd,
      env: {
        ...process.env,
        GITHUB_SHA: sha,
        RUNNER_TEMP: cwd,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: join(cwd, "summary"),
      },
    }).status;
  }
  const first = commit("config/example.cue", "v1");
  assert.equal(check(first), 0);
  commit("README.md", "docs");
  assert.equal(check(first), 0);
  assert.equal(readFileSync(output, "utf8"), "");
  const second = commit("config/example.cue", "v2");
  assert.equal(check(first), 0);
  assert.equal(readFileSync(output, "utf8").trim(), "superseded=true");
  assert.equal(readFileSync(join(cwd, "superseded"), "utf8").trim(), second);
  assert.equal(check(first, ["other"]), 0);
  assert.equal(readFileSync(output, "utf8"), "");
  assert.equal(check(first, ["example", "other"]), 0);
  assert.equal(readFileSync(output, "utf8"), "");
  const both = commit("config/other.cue", "other");
  const scope = (base, head) => JSON.parse(execFileSync("bash", [
    fileURLToPath(new URL("../starter/.github/scripts/deployment-scope.sh", import.meta.url)),
    base, head,
  ], { cwd, encoding: "utf8" }));
  assert.deepEqual(scope(first, second), ["example"]);
  assert.deepEqual(scope(first, both), ["example", "other"]);
  assert.equal(check(first, ["example", "other"]), 0);
  assert.equal(readFileSync(output, "utf8").trim(), "superseded=true");
  const shared = commit("config/schema.cue", "shared");
  assert.equal(scope(both, shared), null);
  assert.equal(check(both, ["other"]), 0);
  assert.equal(readFileSync(output, "utf8").trim(), "superseded=true");
  assert.notEqual(check("deadbeef"), 0);
  assert.equal(readFileSync(output, "utf8"), "");
});
