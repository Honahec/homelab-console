import { readFile, writeFile } from "node:fs/promises";

// These are the only files a new private repository receives.
const paths = [
  ".gitignore",
  "LICENSE",
  "README.md",
  "go.mod",
  "go.sum",
  "cue.mod/module.cue",
  "homelab-schema.cue",
  "homelab-outputs.cue",
  "config/00-package.cue",
  ...["deploy", "validate", "host-lifecycle", "resolve-image"].map((name) => `.github/workflows/${name}.yml`),
  ".github/scripts/merge-batch.py",
  ".github/actions/validate-stack/action.yml",
  ".github/actions/image-review/compare.py",
  ".github/actions/image-review/changelog.py",
  ...["export-base-rules", "check-image-tags", "configure-ssh", "deployment-scope", "deployment-freshness", "host-lifecycle"].map(
    (name) => `.github/scripts/${name}.sh`,
  ),
  ...["main", "images", "remote", "environment", "environment_http"].flatMap((name) => [
    `cmd/homelab/${name}.go`,
    `cmd/homelab/${name}_test.go`,
  ]),
  ...[
    "adopt-host",
    "bootstrap-host",
    "cleanup-images",
    "host-env-identity",
    "init-databases",
    "retire-host",
    "revoke-host-key",
    "setup-tunnel",
    "verify",
  ].map((name) => `ops/${name}.sh`),
];
const additions = await Promise.all(
  paths.map(async (path) => ({
    path,
    contents: (await readFile(new URL("../starter/" + path.replace(/^\.github\/workflows\//, "workflows/"), import.meta.url))).toString("base64"),
  })),
);
await writeFile(
  new URL("../worker/starter.generated.json", import.meta.url),
  JSON.stringify(additions),
);
