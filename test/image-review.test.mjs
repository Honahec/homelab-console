import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const actionDir = fileURLToPath(new URL("../starter/.github/actions/image-review", import.meta.url));

test("image-review flags major upgrades and aggregates vX.0.0 release notes alongside target release", () => {
  const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(actionDir)})
import changelog
from compare import ImageMetadata, is_major_upgrade

assert is_major_upgrade("2.19.3", "3.1.0") is True
assert is_major_upgrade("3.0.0", "3.1.0") is False
assert is_major_upgrade("v1.2.0", "v2.0.0") is True

responses = {
    "repos/example/app/releases/tags/v3.1.0": {"body": "- Minor polish in v3.1.0"},
    "repos/example/app/releases?per_page=30": [
        {"tag_name": "v3.1.0", "body": "- Minor polish in v3.1.0"},
        {"tag_name": "v3.0.1", "body": "- Patch fix"},
        {"tag_name": "v3.0.0", "body": "- Breaking: runs as UID 65532 and requires /app/cache"},
        {"tag_name": "v2.19.3", "body": "- Old release"},
    ],
}
changelog.github = lambda path: responses.get(path, {})

before = ImageMetadata("sha256:old", "2.19.3", "", "example/app")
after = ImageMetadata("sha256:new", "3.1.0", "", "example/app")
lines = changelog.release_notes(before, after)
print(json.dumps(lines, ensure_ascii=False))
`;
  const output = execFileSync("python3", ["-B", "-c", script], { encoding: "utf8" });
  const lines = JSON.parse(output);
  const joined = lines.join("\n");
  assert.match(joined, /上游发布说明 · v3\.1\.0/);
  assert.match(joined, /关键主版本发布说明 · v3\.0\.0/);
  assert.match(joined, /UID 65532/);
  assert.match(joined, /releases\/tag\/v3\.0\.0/);
});
