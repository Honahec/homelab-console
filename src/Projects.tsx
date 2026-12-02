import { MessageError } from "@/i18n/message-error";
import { useTranslation } from "react-i18next";
import { LanguageSelect } from "./LanguageSelect";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type Project } from "@/lib/api";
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
  const { t } = useTranslation();
  const [pending, setPending] = useState(project?.pending ? project : null);
  const [mode, setMode] = useState("bind");
  const [existing, setExisting] = useState("");
  const [name, setName] = useState("homelab");
  const task = useMutation({
    mutationFn: async (action: "bind" | "create" | "initialize") => {
      if (action === "bind") return api<{ id: string }>("projects/bind", { name: existing.trim() });
      let target = pending;
      if (action === "create") {
        const { id } = await api<{ id: string }>("projects/create", {
          name: name.trim(),
        });
        target = { id, name: login + "/" + name.trim(), pending: true };
        setPending(target);
      }
      if (!target) throw new MessageError("projects.selectARepositoryToInitialize");
      return api<{ id: string }>("projects/initialize", { id: target.id });
    },
    onSuccess: ({ id }) => location.replace("/?project=" + id),
  });

  const logoutButton = (
    <Button type="button" variant="ghost" onClick={onLogout} disabled={task.isPending}>
      {t("projects.signOut")}
    </Button>
  );

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-lg flex-col justify-center p-5">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <h1 className="font-heading text-base leading-snug font-medium">{t("projects.homelabProjects")}</h1>
            <LanguageSelect />
          </div>
          <CardDescription>{t("projects.signedInToGithubAsLogin", { login })}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {pending ? (
            <Button disabled={task.isPending} onClick={() => task.mutate("initialize")}>
              {t("projects.continueInitializingName", { name: pending.name })}
            </Button>
          ) : (
            project && (
              <Button
                disabled={task.isPending}
                onClick={() => location.assign("/?project=" + project.id)}
              >
                {t("projects.openName", { name: project.name })}
              </Button>
            )
          )}
          <Tabs
            value={mode}
            onValueChange={(next) => {
              if (task.isPending || (next !== "bind" && next !== "create")) return;
              setMode(next);
              task.reset();
            }}
          >
            <TabsList>
              <TabsTrigger disabled={task.isPending} value="bind">
                {t("projects.bindExistingProject")}
              </TabsTrigger>
              <TabsTrigger disabled={task.isPending} value="create">
                {t("projects.createPrivateProject")}
              </TabsTrigger>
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
                    <FieldLabel htmlFor="existing">{t("projects.privateRepository")}</FieldLabel>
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
                      {t("projects.bindRepository")}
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
                      {t("projects.createUnderOwner", { login })}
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
                      {t("projects.createAndInitialize")}
                    </Button>
                  </div>
                </FieldGroup>
              </form>
            </TabsContent>
          </Tabs>
          {task.isPending && <p role="status">{t("projects.connectingToGithub")}</p>}
          <Issue error={task.error || logoutError} />
          {task.isError && pending && <p>{t("projects.grantAccess")}</p>}
        </CardContent>
      </Card>
    </main>
  );
}
