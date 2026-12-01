import { readFileSync } from "node:fs";
import manifest from "./package.json" with { type: "json" };
import { privateDeploymentVersion } from "./shared/deployment-notes.ts";
import { spawnSync } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";

import { unstable_readConfig } from "wrangler";
import { cloudflare } from "@cloudflare/vite-plugin";

// Workers Builds checks out the installation repository. Only embed the GitHub
// owner and name, since an HTTPS remote can include a checkout credential.
const remote = spawnSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).stdout?.trim() ?? "";
const source = remote.match(/^(?:https:\/\/(?:[^/@]+@)?github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i)?.[1];

export default defineConfig({
  define: {
    __PRIVATE_DEPLOYMENT_VERSION__: JSON.stringify(privateDeploymentVersion(
      readFileSync(new URL("./CHANGELOG.md", import.meta.url), "utf8"), "v" + manifest.version,
    )),
    __CONSOLE_REPOSITORY__: JSON.stringify(source ?? ""),
    __CONSOLE_WORKER_NAME__: JSON.stringify(process.env.WRANGLER_CI_OVERRIDE_NAME || unstable_readConfig({}).name || manifest.name),
    __CONSOLE_BRANCH__: JSON.stringify(process.env.WORKERS_CI_BRANCH ?? ""),
  },
  plugins: [react(), tailwindcss(), cloudflare()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
