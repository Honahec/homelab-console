import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, KeyRound, ServerOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { api } from "@/lib/api";
import type { Snapshot } from "@/lib/api";
import { actionSecrets, encryptEnvironment } from "@/lib/credentials";
import { cue, options } from "@/lib/cue";
import type { Host } from "@/lib/cue";
import { EnumField, Issue } from "./Controls";

export function AddHost({
  snapshot,
  onChange,
}: {
  snapshot: Snapshot;
  onChange: (number: number) => void;
}) {
  const [profile, setProfile] = useState(
    options.bootstrap.find((value) => value !== "existing") ?? "",
  );
  const add = useMutation({
    mutationFn: async (data: FormData) => {
      const host = String(data.get("id") ?? "").trim();
      const name = String(data.get("name") ?? "").trim();
      const email = String(data.get("email") ?? "").trim();
      const path = "config/" + host + ".cue";
      if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(host) || host.length > 32 || snapshot.files[path]) {
        throw new Error("请使用有效的唯一主机标识，最多 32 个字符。");
      }
      const config = {
        metadata: { name, lifecycle: "pending", credentials: "managed", bootstrap: profile },
        restart: options.restart[0],
        services: {},
        networks: { edge: {}, backend: { internal: true } },
        caddy: { email, sites: {} },
        hostEnv: {},
      };
      const source = await cue<string>({
        action: "edit",
        source: "package homelab\n\nhosts: " + JSON.stringify(host) + ": {}\n",
        path: ["hosts", host],
        values: config,
      });
      await cue({ action: "inspect", files: { ...snapshot.files, [path]: source } });
      return api<{ number: number }>("changes", {
        revision: snapshot.revision,
        host,
        title: "config(" + host + "): add host",
        source,
      });
    },
    onSuccess: ({ number }) => onChange(number),
  });
  return (
    <Sheet>
      <SheetTrigger render={<Button />}>
        <Plus data-icon="inline-start" />
        添加服务器
      </SheetTrigger>
      <SheetContent className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>添加服务器</SheetTitle>
          <SheetDescription>清单变更合并后，即可连接已有 VPS 并初始化。</SheetDescription>
        </SheetHeader>
        <form
          className="p-4"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate(new FormData(event.currentTarget));
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-host-id">主机标识</FieldLabel>
              <Input
                id="new-host-id"
                name="id"
                required
                maxLength={32}
                placeholder="例如 tokyo-2"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-host-name">显示名称</FieldLabel>
              <Input id="new-host-name" name="name" required />
            </Field>
            <EnumField
              label="系统"
              value={profile}
              values={options.bootstrap.filter((value) => value !== "existing")}
              change={setProfile}
            />
            <Field>
              <FieldLabel htmlFor="new-host-email">Caddy 证书邮箱</FieldLabel>
              <Input id="new-host-email" name="email" type="email" required />
            </Field>
            <Issue error={add.error} />
            <Button type="submit" disabled={add.isPending}>
              创建清单变更
            </Button>
          </FieldGroup>
        </form>
      </SheetContent>
    </Sheet>
  );
}

interface OperationState {
  runs: { id: number; title: string; status: string; conclusion: string | null }[];
  ready: boolean;
  recipient?: string;
}

export function HostOperations({
  hostId,
  host,
  snapshot,
  onChange,
}: {
  hostId: string;
  host: Host;
  snapshot: Snapshot;
  onChange: (number: number) => void;
}) {
  const queryClient = useQueryClient();
  const [environment, setEnvironment] = useState({ file: "", key: "" });
  const [retirementConfirmation, setRetirementConfirmation] = useState("");
  const [migrationOpen, setMigrationOpen] = useState(false);
  const base = "hosts/" + hostId;
  const managed = host.metadata.credentials === "managed";
  const operations = useQuery({
    queryKey: ["host", hostId],
    queryFn: () => api<OperationState>(base),
    refetchInterval: (query) => (query.state.data?.runs[0]?.status === "completed" ? false : 8000),
  });
  const action = useMutation({
    mutationFn: (action: { path: string; body: object }) =>
      api<{ number?: number | null; id?: number }>(base + "/" + action.path, {
        ...action.body,
        revision: snapshot.revision,
      }),
    onSuccess: ({ number }) => {
      void queryClient.invalidateQueries({ queryKey: ["host", hostId] });
      if (number) onChange(number);
    },
  });
  const propose = useMutation({
    mutationFn: async (transition: "active" | "retiring" | "managed") => {
      const path = "config/" + hostId + ".cue";
      const source = await cue<string>({
        action: "edit",
        source: snapshot.files[path],
        path: ["hosts", hostId, "metadata"],
        values: transition === "managed" ? { credentials: "managed" } : { lifecycle: transition },
      });
      await cue({ action: "inspect", files: { ...snapshot.files, [path]: source } });
      return api<{ number: number }>("changes", {
        revision: snapshot.revision,
        host: hostId,
        title: "config(" + hostId + "): " + transition,
        source,
      });
    },
    onSuccess: ({ number }) => onChange(number),
  });
  const bootstrap = useMutation({
    mutationFn: async (input: FormData) => {
      const suppliedKey = String(input.get("key")).trim();
      if (
        !suppliedKey.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----") ||
        !suppliedKey.endsWith("-----END OPENSSH PRIVATE KEY-----")
      ) {
        throw new Error("请输入 OpenSSH 格式的一次性私钥。");
      }
      const [bootstrapKey, deployKey] = await actionSecrets(
        suppliedKey,
        await cue<string>({ action: "new-key" }),
      );
      return api(base + "/bootstrap", {
        revision: snapshot.revision,
        endpoint: String(input.get("endpoint")).trim(),
        port: Number(input.get("port")),
        user: String(input.get("user")).trim(),
        fingerprint: String(input.get("fingerprint")).trim(),
        bootstrapKey,
        deployKey,
      });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["host", hostId] }),
  });
  const adoption = useMutation({
    mutationFn: async (fingerprint: string) => {
      const [deployKey] = await actionSecrets(await cue<string>({ action: "new-key" }));
      return api(base + "/adopt", { revision: snapshot.revision, deployKey, fingerprint });
    },
    onSuccess: () => {
      setMigrationOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["host", hostId] });
    },
  });
  const writeEnvironment = useMutation({
    mutationFn: async (value: string) => {
      const recipient = operations.data?.recipient;
      if (!recipient) throw new Error("该主机未登记环境加密密钥。");
      if (/[\0\r\n]/.test(value)) throw new Error("请使用单行环境变量值。");
      const payload = await encryptEnvironment(recipient, {
        ...environment,
        value,
        revision: snapshot.revision,
        host: hostId,
      });
      return api(base + "/environment", { revision: snapshot.revision, payload });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["host", hostId] }),
  });
  const current = operations.data?.runs[0];
  const pending = current && current.status !== "completed";
  const ready = operations.data?.ready;
  const newestBootstrapped = operations.data?.runs.find(
    (run) => run.title === "bootstrap · " + hostId && run.conclusion === "success",
  );
  const newestRetired = operations.data?.runs.find(
    (run) => run.title === "retire · " + hostId && run.conclusion === "success",
  );
  const newestAdopted = operations.data?.runs.find(
    (run) => run.title === "adopt · " + hostId && run.conclusion === "success",
  );
  const envFiles = Object.fromEntries(
    Object.entries(host.services)
      .filter(([, service]) => service.env)
      .map(([file, service]) => [file, Object.keys(service.env ?? {})]),
  );
  if (host.hostEnv && Object.keys(host.hostEnv).length)
    envFiles[hostId] = Object.keys(host.hostEnv);

  return (
    <Card>
      <CardHeader>
        <CardTitle>部署连接与运维</CardTitle>
        {current && <CardDescription>#{current.id}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Issue
          error={
            operations.error ||
            action.error ||
            propose.error ||
            bootstrap.error ||
            adoption.error ||
            writeEnvironment.error
          }
        />
        {current && (
          <Badge
            className="self-start"
            variant={current.conclusion === "failure" ? "destructive" : "secondary"}
          >
            {current.title} · {current.conclusion ?? current.status}
          </Badge>
        )}
        {!managed && (
          <p className="text-sm text-muted-foreground">
            当前使用仓库级 SSH 凭据。
          </p>
        )}
        {!managed &&
          (ready ? (
            <div>
              <Button onClick={() => propose.mutate("managed")} disabled={propose.isPending}>
                提交凭据迁移变更
              </Button>
            </div>
          ) : newestAdopted ? (
            <div>
              <Button
                onClick={() =>
                  action.mutate({
                    path: "finish",
                    body: { operation: "adopt", run: newestAdopted.id },
                  })
                }
                disabled={action.isPending}
              >
                确认 SSH 验证结果
              </Button>
            </div>
          ) : (
            <div>
              <Dialog open={migrationOpen} onOpenChange={setMigrationOpen}>
                <DialogTrigger render={<Button variant="outline" disabled={pending} />}>
                  迁移 SSH 凭据
                </DialogTrigger>
                <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
                  <DialogHeader className="pr-8">
                    <DialogTitle>迁移 {hostId} 的 SSH 凭据</DialogTitle>
                    <DialogDescription>
                      使用现有部署凭据连接服务器，验证新的专用部署密钥。验证通过后，再提交变更切换凭据。
                    </DialogDescription>
                  </DialogHeader>
                  <form
                    className="flex flex-col gap-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      adoption.mutate(
                        String(new FormData(event.currentTarget).get("fingerprint")).trim(),
                      );
                    }}
                  >
                    <FieldGroup>
                      <HostFingerprintField id="adopt-fingerprint" />
                      <Issue error={adoption.error} />
                    </FieldGroup>
                    <DialogFooter>
                      <Button type="submit" disabled={adoption.isPending}>
                        验证并登记新密钥
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          ))}
        {managed &&
          host.metadata.lifecycle === "pending" &&
          !ready &&
          (newestBootstrapped ? (
            <div>
              <Button
                disabled={action.isPending}
                onClick={() =>
                  action.mutate({
                    path: "finish",
                    body: { operation: "bootstrap", run: newestBootstrapped.id },
                  })
                }
              >
                验证并清理初始化凭据
              </Button>
            </div>
          ) : (
            <Sheet>
              <SheetTrigger render={<Button disabled={bootstrap.isPending || pending} />}>
                <KeyRound data-icon="inline-start" />
                初始化服务器
              </SheetTrigger>
              <SheetContent className="overflow-y-auto">
                <SheetHeader>
                  <SheetTitle>初始化 {hostId}</SheetTitle>
                </SheetHeader>
                <form
                  className="p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    bootstrap.mutate(new FormData(form), {
                      onSettled: () => {
                        const field = form.elements.namedItem("key");
                        if (field instanceof HTMLTextAreaElement) field.value = "";
                      },
                    });
                  }}
                >
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="ssh-host">SSH 地址</FieldLabel>
                      <Input id="ssh-host" name="endpoint" required />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="ssh-port">端口</FieldLabel>
                      <Input
                        id="ssh-port"
                        name="port"
                        type="number"
                        min={1}
                        max={65535}
                        defaultValue={22}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="ssh-user">管理员账号</FieldLabel>
                      <Input id="ssh-user" name="user" defaultValue="root" required />
                    </Field>
                    <HostFingerprintField id="ssh-fingerprint" />
                    <Field>
                      <FieldLabel htmlFor="bootstrap-key">一次性管理员私钥</FieldLabel>
                      <Textarea
                        id="bootstrap-key"
                        name="key"
                        rows={5}
                        autoComplete="off"
                        spellCheck={false}
                        required
                      />
                    </Field>
                    <Issue error={bootstrap.error} />
                    <Button type="submit" disabled={bootstrap.isPending}>
                      连接并初始化
                    </Button>
                  </FieldGroup>
                </form>
              </SheetContent>
            </Sheet>
          ))}
        {host.metadata.lifecycle === "pending" && ready && (
          <div>
            <Button
              disabled={propose.isPending || Object.keys(host.services).length === 0}
              onClick={() => propose.mutate("active")}
            >
              提交启用变更
            </Button>
          </div>
        )}
        {managed && host.metadata.lifecycle === "active" && (
          <div className="flex flex-wrap gap-2">
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" />}>
                <ServerOff data-icon="inline-start" />
                退役服务器
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>退役 {hostId}？</AlertDialogTitle>
                  <AlertDialogDescription>
                    合并后停止向此主机发布，再执行停止 Compose 服务和撤销密钥。数据卷和备份保留。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction onClick={() => propose.mutate("retiring")}>
                    创建退役变更
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            {ready && Object.keys(envFiles).length > 0 && (
              <Sheet>
                <SheetTrigger render={<Button variant="outline" />}>设置环境变量</SheetTrigger>
                <SheetContent className="overflow-y-auto">
                  <SheetHeader>
                    <SheetTitle>{hostId} 的生产环境</SheetTitle>
                  </SheetHeader>
                  <form
                    className="p-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = event.currentTarget;
                      const value = String(new FormData(form).get("value") ?? "");
                      form.reset();
                      writeEnvironment.mutate(value);
                    }}
                  >
                    <FieldGroup>
                      <EnumField
                        label="环境文件"
                        value={environment.file}
                        values={Object.keys(envFiles)}
                        change={(file) => setEnvironment({ file, key: "" })}
                      />
                      <EnumField
                        label="变量名"
                        value={environment.key}
                        values={envFiles[environment.file] ?? []}
                        change={(key) => setEnvironment({ ...environment, key })}
                      />
                      <Field>
                        <FieldLabel htmlFor="env-value">新值</FieldLabel>
                        <Input
                          id="env-value"
                          name="value"
                          type="password"
                          autoComplete="off"
                          maxLength={8192}
                        />
                      </Field>
                      <Issue error={action.error} />
                      <Button
                        type="submit"
                        disabled={!environment.key || writeEnvironment.isPending}
                      >
                        加密并写入
                      </Button>
                    </FieldGroup>
                  </form>
                </SheetContent>
              </Sheet>
            )}
          </div>
        )}
        {managed && host.metadata.lifecycle === "retiring" && (
          <div className="flex flex-wrap gap-2">
            {newestRetired ? (
              <Button
                disabled={action.isPending}
                onClick={() =>
                  action.mutate({
                    path: "finish",
                    body: { operation: "retire", run: newestRetired.id },
                  })
                }
              >
                删除 Actions 凭据并提交移除
              </Button>
            ) : (
              <Button
                variant="destructive"
                disabled={action.isPending || pending}
                onClick={() => action.mutate({ path: "retire", body: {} })}
              >
                停止服务并撤销密钥
              </Button>
            )}
            {!newestRetired && current?.title === "retire · " + hostId && !pending && (
              <AlertDialog>
                <AlertDialogTrigger render={<Button variant="outline" />}>
                  移除不可达主机
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>移除清单中的 {hostId}？</AlertDialogTitle>
                    <AlertDialogDescription>
                      此操作会清理 GitHub Actions 设置。远端容器和密钥的状态仍待确认。
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <Field>
                    <FieldLabel htmlFor="confirm-retire">输入主机标识 {hostId}</FieldLabel>
                    <Input
                      id="confirm-retire"
                      value={retirementConfirmation}
                      onChange={(event) => setRetirementConfirmation(event.target.value)}
                    />
                  </Field>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={retirementConfirmation !== hostId || action.isPending}
                      onClick={() =>
                        action.mutate({
                          path: "remove-unreachable",
                          body: { run: current.id, confirmation: retirementConfirmation },
                        })
                      }
                    >
                      删除 Actions 设置并提交变更
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function HostFingerprintField({ id }: { id: string }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>SSH 主机指纹</FieldLabel>
      <Input
        id={id}
        name="fingerprint"
        placeholder="SHA256:…"
        aria-describedby={id + "-help"}
        spellCheck={false}
        required
      />
      <FieldDescription id={id + "-help"} className="flex flex-col gap-2">
        <span>
          Actions 用它核对服务器身份。请在云厂商控制台的终端运行下面的命令，复制输出中的 SHA256 值。
        </span>
        <code className="wrap-anywhere">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>
      </FieldDescription>
    </Field>
  );
}
