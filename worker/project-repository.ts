import { HTTPException } from "hono/http-exception";
import { defaultBranch, github } from "./github.ts";

const required = [
  "cue.mod/module.cue",

  ".github/workflows/validate.yml",
  ".github/workflows/deploy.yml",
  ".github/workflows/host-lifecycle.yml",
];

export async function privateRepo(token: string, name: string, expectedId?: string) {
  const [owner, repo] = name.split("/");
  const client = github(token);
  const { data } = await client.request("GET /repos/{owner}/{repo}", { owner, repo });
  if (data.visibility !== "private" || (expectedId && String(data.id) !== expectedId)) {
    throw new HTTPException(403, { message: "请选择有权访问的 Private 仓库。" });
  }
  return { client, owner: data.owner.login, repo: data.name, data };
}

export async function checkLayout(target: Awaited<ReturnType<typeof privateRepo>>) {
  const { client, owner, repo, data } = target;
  if (data.default_branch !== defaultBranch)
    throw new HTTPException(409, { message: "Homelab 的默认分支需要是 main。" });
  const tree = await client.request("GET /repos/{owner}/{repo}/git/trees/{tree_sha}", {
    owner,
    repo,
    tree_sha: defaultBranch,
    recursive: "1",
  });
  const files = new Set(
    tree.data.tree.filter((item) => item.type === "blob").map((item) => item.path),
  );
  const rules = files.has("homelab-schema.cue")
    ? ["homelab-schema.cue", "homelab-outputs.cue", "config/00-package.cue"]
    : ["config/schema.cue", "config/outputs.cue"];
  const missing = [...required, ...rules].filter((path) => !files.has(path));
  if (missing.length)
    throw new HTTPException(409, { message: "缺少 Homelab 文件：" + missing.join(", ") });
}
