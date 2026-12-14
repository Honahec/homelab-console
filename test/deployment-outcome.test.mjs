import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { diagnoseDeployment } from "../worker/deployment-diagnostics.ts";

const workflow = readFileSync(new URL("../starter/workflows/deploy.yml", import.meta.url), "utf8");
const summarize = workflow.split("        id: outcome\n")[1]
  .split("\n      - ")[0].split("        run: |\n")[1];

test("Starter summarizes the report layouts used by single and multiple downloads", (t) => {
  const single = { "deployment-result.json": "verified" };
  const multiple = { "deployment-node-1/deployment-result.json": "verified", "deployment-other-1/deployment-result.json": "missing_env" };
  const cases = [
    [1, single, "verified"],
    [2, multiple, "partial"],
    [2, single, "unreported"],
    [0, {}, "no_targets"],
  ];
  for (const [count, reports, expected] of cases) {
    const root = mkdtempSync(join(tmpdir(), "homelab-outcome-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [file, state] of Object.entries(reports)) {
      const path = join(root, "host-results", file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify({ state }));
    }
    const output = join(root, "outputs");
    execFileSync("bash", ["-c", summarize], { env: {
      ...process.env,
      RUNNER_TEMP: root,
      GITHUB_OUTPUT: output,
      MATRIX: JSON.stringify(Array.from({ length: count }, () => ({}))),
      SUPERSEDED: "false",
    } });
    assert.equal(readFileSync(output, "utf8").trim(), `result=${expected}`);
  }
});

test("diagnoseDeployment surfaces container error details over generic unhealthy message", () => {
  const log = [
    "2026-12-14T15:33:10Z dependency failed to start: container homelab-demo-pocket-id-1 is unhealthy",
    "2026-12-14T15:33:11Z ##[error]container homelab-demo-pocket-id-1 (running/unhealthy): open /app/data/pocket-id.db: permission denied",
  ].join("\n");
  const result = diagnoseDeployment(log, "failure");
  assert.equal(result.reason, "containerUnhealthy");
  assert.match(result.evidence ?? "", /permission denied/);
});
