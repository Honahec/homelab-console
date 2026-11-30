import { execFileSync } from "node:child_process";
import { privateFilePath } from "../shared/deployment-notes.ts";

// Compare the files an existing private installation actually receives.
function snapshot(ref) {
  const records = execFileSync("git", ["ls-tree", "-rz", ref, "--", "starter"], {
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean)
    .map((line) => line.split("\t"));
  const legacy = !records.some(([, path]) => path === "starter/homelab-schema.cue");
  return records
    .flatMap(([object, source]) => {
      const path = privateFilePath(source, legacy);
      return path ? [path + "\t" + object] : [];
    })
    .sort()
    .join("\n");
}

export function deploymentField(changelog, tag, ref = "HEAD") {
  const tags = [...changelog.matchAll(/^## (v\d+\.\d+\.\d+)\s*$/gm)].map((m) => m[1]);
  const previous = tags[tags.indexOf(tag) + 1];
  return (
    "<!-- private-deployment-files: " + (!previous || snapshot(ref) !== snapshot(previous)) + " -->"
  );
}
