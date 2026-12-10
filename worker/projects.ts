import { ConsoleError } from "./console-error.ts";
import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { base64, defaultBranch, github } from "./github.ts";
import { readProject, selectProject, type Environment } from "./session.ts";
import { installedDeployment, starterMarker } from "./starter-update.ts";
import { checkLayout, privateRepo } from "./project-repository.ts";
import additions from "./starter.generated.json" with { type: "json" };

export const projectRoutes = new Hono<Environment>();
const repoName = /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,99}$/;
const fullName = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,99}$/);
projectRoutes.post("/bind", async (c) => {
  const { token, login } = c.get("session");
  const { name } = z.object({ name: fullName }).parse(await c.req.json());
  const target = await privateRepo(token, name);
  await checkLayout(target);
  await selectProject(c, {
    id: String(target.data.id),
    name: target.data.full_name,
    login,
    pending: false,
  });
  return c.json({ id: String(target.data.id) });
});

projectRoutes.post("/create", async (c) => {
  const { token, login } = c.get("session");
  const { name } = z.object({ name: z.string().trim().regex(repoName) }).parse(await c.req.json());
  const { data } = await github(token).request("POST /user/repos", {
    name,
    private: true,
    auto_init: true,
  });
  await selectProject(c, { id: String(data.id), name: data.full_name, login, pending: true });
  return c.json({ id: String(data.id) }, 201);
});

projectRoutes.post("/initialize", async (c) => {
  const { login, token } = c.get("session");
  const project = await readProject(c, login);
  const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(await c.req.json());
  if (!project?.pending || project.id !== id)
    throw new ConsoleError(409, "请选择刚创建的仓库继续初始化。", "chooseNewRepo");
  const target = await privateRepo(token, project.name, id);
  const { client, owner, repo, data } = target;
  const branch = data.default_branch;
  const { data: head } = await client.request("GET /repos/{owner}/{repo}/commits/{ref}", {
    owner,
    repo,
    ref: branch,
  });
  if (!head.parents.length) {
    if (head.files?.length !== 1 || head.files[0].filename !== "README.md")
      throw new ConsoleError(409, "仓库已有其他内容，请检查后绑定。", "repoNotEmpty");
    if (branch !== defaultBranch)
      await client.request("POST /repos/{owner}/{repo}/branches/{branch}/rename", {
        owner,
        repo,
        branch,
        new_name: defaultBranch,
      });
    await client.graphql(
      "mutation Seed($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
      {
        input: {
          branch: { repositoryNameWithOwner: data.full_name, branchName: defaultBranch },
          expectedHeadOid: head.sha,
          message: { headline: "feat: initialize private homelab" },
          fileChanges: { additions: [...additions, { path: starterMarker, contents: base64(installedDeployment + "\n") }] },
        },
      },
    );
  } else {
    // The seed commit may have succeeded before the response reached the browser.
    await checkLayout(target);
  }
  await client.request("PUT /repos/{owner}/{repo}/environments/{environment_name}", {
    owner,
    repo,
    environment_name: "production",
  });
  await selectProject(c, { ...project, pending: false });
  return c.json({ id });
});

export const requireProject: MiddlewareHandler<Environment> = async (c, next) => {
  const { login, token } = c.get("session");
  const project = await readProject(c, login);
  if (!project || project.pending || project.id !== c.req.header("X-Homelab-Project"))
    throw new ConsoleError(409, "当前项目已更改，请刷新页面并确认目标仓库。", "projectChanged");
  const target = await privateRepo(token, project.name, project.id);
  if (target.data.default_branch !== defaultBranch)
    throw new ConsoleError(409, "Homelab 的默认分支需要是 main。", "mainRequired");
  c.set("project", { ...project, name: target.data.full_name });
  c.set("canWriteProject", target.data.permissions?.push === true);
  await next();
};
