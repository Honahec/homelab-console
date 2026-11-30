// Validate the generated private repository layout so local action references resolve.
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import files from "../worker/starter.generated.json" with { type: "json" };

const root = process.argv[2];
for (const { path, contents } of files) {
  const destination = join(root, path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, Buffer.from(contents, "base64"));
}
execFileSync("actionlint", [], { cwd: root, stdio: "inherit" });
