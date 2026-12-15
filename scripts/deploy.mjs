import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(resolve(rootDir, "package.json"), "utf8"));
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

function preserveVpcServices(vpcServices) {
  if (vpcServices.size === 0) return;
  const redirectPath = resolve(rootDir, ".wrangler/deploy/config.json");
  if (!existsSync(redirectPath)) return;
  const redirect = JSON.parse(readFileSync(redirectPath, "utf8"));
  if (typeof redirect.configPath !== "string") return;
  const generatedPath = resolve(dirname(redirectPath), redirect.configPath);
  if (!existsSync(generatedPath)) return;
  const config = JSON.parse(readFileSync(generatedPath, "utf8"));
  const existing = Array.isArray(config.vpc_services) ? config.vpc_services : [];
  const declared = new Set(existing.map((entry) => entry.binding));
  const merged = [...existing];
  let added = 0;
  for (const [binding, service_id] of vpcServices) {
    if (declared.has(binding)) continue;
    merged.push({ binding, service_id });
    added++;
  }
  if (added === 0) return;
  config.vpc_services = merged;
  writeFileSync(generatedPath, JSON.stringify(config));
  console.log(`Preserving ${added} VPC service binding(s) from the active Worker version.`);
}

const preservedVpcServices = new Map();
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
  for (const binding of info.resources?.bindings ?? []) {
    if (
      binding?.type === "vpc_service" &&
      typeof binding.name === "string" &&
      typeof binding.service_id === "string"
    ) {
      preservedVpcServices.set(binding.name, binding.service_id);
    }
  }
}

// Workers Builds runs the build before the deploy command.
if (!process.env.WORKERS_CI && !process.argv.includes("--built"))
  execFileSync("pnpm", ["run", "build"], { stdio: "inherit" });
preserveVpcServices(preservedVpcServices);
execFileSync("wrangler", ["deploy", "--tag", tag, "--message", "Release " + tag], { stdio: "inherit" });
