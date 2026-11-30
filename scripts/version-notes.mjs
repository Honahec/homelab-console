import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { deploymentField } from "./deployment-notes.mjs";
import { join } from "node:path";

const manifest = JSON.parse(readFileSync("package.json"));
const tag = "v" + manifest.version;
const changelog = readFileSync("CHANGELOG.md", "utf8");
const heading = "## " + tag;
const hint = "<!-- For incompatible changes, describe the impact and migration in both languages. Prefix the bullets with **Breaking:** and **破坏性变更：**. -->";
const field = deploymentField(changelog, tag);
const template = heading + "\n\n" + field + "\n\n" + hint + "\n\n### English\n\n- \n\n### 中文\n\n- \n";
const draftDir = mkdtempSync(join(tmpdir(), "homelab-release-"));
const draft = join(draftDir, "CHANGELOG.md");
let tty;

try {
  const sections = changelog.split(/(?=^## )/m);
  const index = sections.findIndex(section => section.split("\n", 1)[0].trim() === heading);
  const existing = index === -1 ? undefined : sections[index];
  const pending = sections.findIndex(section => /^## Unreleased\r?$/m.test(section));
  const usePending = !existing && pending !== -1;
  const initial = usePending
    ? sections[pending].replace(/^## Unreleased/, heading + "\n\n" + field)
    : existing ?? template;
  writeFileSync(draft, initial);

  // pnpm can pipe lifecycle stdio even when the maintainer is in a terminal.
  if (process.platform !== "win32") {
    try { tty = openSync("/dev/tty", "r+"); } catch { /* Noninteractive release. */ }
  }
  if (tty !== undefined || process.stdin.isTTY || !existing) {
    const editor = execFileSync("git", ["var", "GIT_EDITOR"], { encoding: "utf8" }).trim();
    const result = spawnSync(editor + " CHANGELOG.md", {
      cwd: draftDir, shell: true, stdio: tty === undefined ? "inherit" : [tty, tty, tty],
    });
    if (result.status !== 0) throw new Error("Release notes editor exited without saving");
  }

  const entry = readFileSync(draft, "utf8").replace(hint + "\n\n", "").trim();
  const parts = entry.split(/^### /m);
  if (parts.length !== 3 || parts[0].trim() !== heading + "\n\n" + field ||
      !/^English\r?\n[\s\S]*[\p{L}\p{N}]/u.test(parts[1]) ||
      !/^中文\r?\n[\s\S]*\p{Script=Han}/u.test(parts[2]) || /^## /m.test(parts[1] + parts[2]))
    throw new Error("Write the English summary and its Chinese translation before tagging");
  if (usePending) sections[pending] = entry + "\n\n";
  else if (index === -1) sections.splice(1, 0, entry + "\n\n");
  else sections[index] = entry + "\n\n";
  writeFileSync("CHANGELOG.md", sections.join("").trimEnd() + "\n");
  execFileSync("git", ["add", "--", "CHANGELOG.md"]);
} catch (error) {
  // pnpm has already written the new version. Restore just that change so a
  // cancelled edit can be retried from the original clean checkout.
  const previous = execFileSync("git", ["show", "HEAD:package.json"], { encoding: "utf8" });
  const oldManifest = JSON.parse(previous);
  if (JSON.stringify({ ...manifest, version: oldManifest.version }) === JSON.stringify(oldManifest))
    writeFileSync("package.json", previous);
  throw error;
} finally {
  if (tty !== undefined) closeSync(tty);
  rmSync(draftDir, { recursive: true, force: true });
}
