import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("a queued batch publishes the validated tree once and refuses changed PRs or main", t => {
  const dir = mkdtempSync(join(tmpdir(), "console-queue-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, PATH: dir + ":" + process.env.PATH, RUNNER_TEMP: dir, GITHUB_REPOSITORY: "example/lab" };
  const repo = join(dir, "checkout"), remote = join(dir, "remote.git");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(dir, "init", "-q", "--bare", "-b", "main", remote);
  git(dir, "clone", "-q", remote, repo);
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Example");
  git(repo, "commit", "--allow-empty", "-qm", "base");
  git(repo, "push", "origin", "main");
  env.GITHUB_OUTPUT = join(dir, "outputs");
  env.GITHUB_SHA = git(repo, "rev-parse", "HEAD");
  env.BATCH_BASE = env.GITHUB_SHA;
  const changes = ["edge", "backup"].map((host, index) => {
    git(repo, "switch", "-qc", host, env.GITHUB_SHA);
    mkdirSync(join(repo, "config"), { recursive: true });
    writeFileSync(join(repo, "config", host + ".cue"), "package homelab\n");
    git(repo, "add", "config");
    git(repo, "commit", "-qm", host);
    const number = index + 1;
    git(repo, "push", "origin", "HEAD:refs/pull/" + number + "/head");
    return { number, head: git(repo, "rev-parse", "HEAD") };
  });
  env.BATCH_CHANGES = JSON.stringify(changes);
  writeFileSync(join(dir, "gh"), `#!/usr/bin/env python3
import sys, os, json
args = sys.argv[1:]
changes = json.loads(os.environ["BATCH_CHANGES"])
if args[0] == "pr":
    result = {"mergeStateStatus":"CLEAN","reviewDecision":"","statusCheckRollup":[],"headRefOid":changes[int(args[2])-1]["head"]}
elif "/runs?" in args[1]:
    result = {"workflow_runs":[{"status":os.getenv("VALIDATION_STATUS", "completed"),"conclusion":os.getenv("CHECK", "success")}]}
else:
    n = int(args[1].split("/")[-1])
    result = {"state":"open","draft":False,"mergeable":True,"base":{"ref":"main"},"head":{"ref":"console/test","sha":os.getenv("CHANGED") or changes[n-1]["head"],"repo":{"full_name":"example/lab"}}}
print(json.dumps(result))
`, { mode: 0o755 });
  const script = fileURLToPath(new URL("../starter/.github/scripts/merge-batch.py", import.meta.url));
  const run = (op, extra = {}, cwd = repo) => spawnSync("python3", [script, op], { cwd, env: { ...env, ...extra }, encoding: "utf8" });
  assert.notEqual(run("prepare", { CHECK: "failure" }).status, 0);
  const prepare = spawnSync("python3", ["-c", `
import os, runpy, sys, time
def finish_validation(seconds):
    assert seconds > 0 and os.environ["VALIDATION_STATUS"] == "in_progress"
    os.environ["VALIDATION_STATUS"] = "completed"
time.sleep = finish_validation
sys.argv = [sys.argv[1], "prepare"]
runpy.run_path(sys.argv[0], run_name="__main__")
`, script], { cwd: repo, env: { ...env, VALIDATION_STATUS: "in_progress" }, encoding: "utf8" });
  assert.match(prepare.stdout, /Waiting for PR checks or approvals: 1, 2/);
  assert.equal(prepare.status, 0, prepare.stderr);
  env.BATCH_REVISION = git(repo, "rev-parse", "HEAD");
  const fresh = join(dir, "publish");
  git(dir, "clone", "-q", "--depth=1", "file://" + remote, fresh);
  assert.notEqual(run("publish", { CHANGED: "a".repeat(40) }, fresh).status, 0);
  assert.equal(git(remote, "rev-parse", "main"), env.GITHUB_SHA);
  const publish = run("publish", {}, fresh);
  assert.equal(publish.status, 0, publish.stderr);
  assert.equal(git(remote, "rev-parse", "main"), env.BATCH_REVISION);
  for (const { head } of changes) git(remote, "merge-base", "--is-ancestor", head, "main");
  assert.equal(run("publish", {}, fresh).status, 0);
  git(repo, "commit", "--allow-empty", "-qm", "new revision");
  git(repo, "push", "origin", "HEAD:main");
  assert.notEqual(run("publish", {}, fresh).status, 0);
  assert.equal(git(remote, "rev-parse", "main"), git(repo, "rev-parse", "HEAD"));
});
