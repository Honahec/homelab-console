import { execFileSync } from "node:child_process";
import { privateRepo, checkLayout } from "../worker/project-repository.ts";
import { prepareStarterPull } from "../worker/starter-update.ts";
import { fileAt } from "../worker/github.ts";
import { privateDeploymentVersion } from "../shared/deployment-notes.ts";
import { stable, upstream } from "../worker/updates.ts";

const [name, tag, ...extra] = process.argv.slice(2);
if (!/^[\w-]+\/[\w.-]+$/.test(name ?? "") || !stable.test(tag ?? "") || extra.length) {
  console.error("Usage: pnpm starter:migrate OWNER/PRIVATE-REPOSITORY vMAJOR.MINOR.PATCH");
  process.exit(1);
}

try {
  const token = execFileSync("gh", ["auth", "token", "--hostname", "github.com"], {
    encoding: "utf8",
  }).trim();
  const target = await privateRepo(token, name);
  await checkLayout(target);
  const { data: release } = await target.client.request(
    "GET /repos/{owner}/{repo}/releases/tags/{tag}",
    { ...upstream, tag },
  );
  if (release.draft || release.prerelease) throw new Error("Choose a published stable release.");
  // The first stable tag shipped before CHANGELOG.md was introduced.
  const changelog = tag === "v1.0.0" ? "" :
    await fileAt({ client: target.client, ...upstream }, "CHANGELOG.md", tag);
  const { pull } = await prepareStarterPull(target, tag, privateDeploymentVersion(changelog, tag));
  console.log(
    pull ? "Review the private migration PR: " + pull : "The Starter is already in sync.",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
