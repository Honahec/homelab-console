import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
const tag = "v" + version;
const semver = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
if (!semver.test(tag)) throw new Error("Expected a stable major.minor.patch version");

function readDeployments() {
  const result = spawnSync("wrangler", ["deployments", "list", "--json"], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 0) return JSON.parse(result.stdout);
  // A new installation has no Worker yet.
  if (result.stderr.includes("[code: 10007]")) return [];
  throw new Error(result.stderr || "Could not read Worker deployments");
}

const active = readDeployments().at(-1);
for (const { version_id, percentage } of active?.versions ?? []) {
  const info = JSON.parse(execFileSync("wrangler", ["versions", "view", version_id, "--json"]));
  const current = info.annotations?.["workers/tag"];
  if (current === tag && percentage === 100) {
    console.log(tag + " is already serving all traffic.");
    process.exit(0);
  }
  if (current && semver.test(current) && current.localeCompare(tag, "en", { numeric: true }) > 0)
    throw new Error("A newer release is already deployed: " + current);
}

// Workers Builds and the tag workflow run the build before the deploy command.
if (!process.env.WORKERS_CI && !process.argv.includes("--built"))
  execFileSync("pnpm", ["run", "build"], { stdio: "inherit" });
execFileSync("wrangler", ["deploy", "--tag", tag, "--message", "Release " + tag], { stdio: "inherit" });
