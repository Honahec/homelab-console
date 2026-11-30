import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type Project } from "@/lib/api";
import { version } from "../package.json";
import { Issue } from "./Controls";

export function Projects({
  login,
  project,
  onLogout,
  logoutError,
}: {
  login: string;
  project: Project | null;
  onLogout: () => void;
  logoutError: unknown;
}) {
  const [pending, setPending] = useState(project?.pending ? project : null);
  const [existing, setExisting] = useState("");
  const [name, setName] = useState("homelab");
  const task = useMutation({
    mutationFn: async (action: "bind" | "create" | "initialize") => {
      if (action === "bind")
        return api<{ id: string }>("projects/bind", { name: existing.trim() });
      let target = pending;
      if (action === "create") {
        const { id } = await api<{ id: string }>("projects/create", {
          name: name.trim(),
        });
        target = { id, name: login + "/" + name.trim(), pending: true };
        setPending(target);
      }
      if (!target) throw new Error("请选择待初始化的仓库。");
      return api<{ id: string }>("projects/initialize", { id: target.id });
    },
    onSuccess: ({ id }) => location.replace("/?project=" + id),
  });

  const sync = useMutation({
    mutationFn: (id: string) => api<{ pull: string | null }>("project/starter-update", {
      tag: "v" + version, acknowledgeBreaking: false,
    }, id),
  });

  const logoutButton = (
    <Button type="button" variant="ghost" onClick={onLogout} disabled={task.isPending}>
      退出登录
    </Button>
  );

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-lg flex-col justify-center p-5">
      <Card>
        <CardHeader>
          <CardTitle>Homelab 项目</CardTitle>
          <CardDescription>已使用 GitHub 账号 {login} 登录</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {pending ? (
            <Button
              disabled={task.isPending}
              onClick={() => task.mutate("initialize")}
            >
              继续初始化 {pending.name}
            </Button>
          ) : (
            project && (
              <Button
                disabled={task.isPending}
                onClick={() => location.assign("/?project=" + project.id)}
              >
                打开 {project.name}
              </Button>
            )
          )}
          {project && !pending && (
            <>
              <Button variant="outline" disabled={sync.isPending || task.isPending} onClick={() => sync.mutate(project.id)}>
                {sync.isPending ? "正在检查部署文件…" : "同步私库部署文件"}
              </Button>
              <Issue error={sync.error} />
              {sync.data && <p role="status">{sync.data.pull
                ? <a className="underline" href={sync.data.pull}>查看部署文件更新 PR</a>
                : "该仓库的部署文件已是当前版本。"}</p>}
            </>
          )}
          <Tabs defaultValue="bind">
            <TabsList>
              <TabsTrigger value="bind">绑定已有项目</TabsTrigger>
              <TabsTrigger value="create">新建私有项目</TabsTrigger>
            </TabsList>
            <TabsContent value="bind">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  task.mutate("bind");
                }}
              >
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="existing">私有仓库</FieldLabel>
                    <Input
                      id="existing"
                      placeholder="owner/repository"
                      value={existing}
                      required
                      onChange={(e) => setExisting(e.target.value)}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    {logoutButton}
                    <Button type="submit" disabled={task.isPending}>
                      绑定仓库
                    </Button>
                  </div>
                </FieldGroup>
              </form>
            </TabsContent>
            <TabsContent value="create">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  task.mutate("create");
                }}
              >
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="new">
                      在 {login} 下创建私有仓库
                    </FieldLabel>
                    <Input
                      id="new"
                      value={name}
                      required
                      onChange={(e) => setName(e.target.value)}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    {logoutButton}
                    <Button type="submit" disabled={task.isPending}>
                      创建并初始化
                    </Button>
                  </div>
                </FieldGroup>
              </form>
            </TabsContent>
          </Tabs>
          {task.isPending && <p role="status">正在连接 GitHub…</p>}
          <Issue error={task.error || logoutError} />
          {task.isError && pending && (
            <p>请确认 GitHub App 已获此仓库的访问权，然后继续初始化。</p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
