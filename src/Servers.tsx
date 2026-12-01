import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Plus, KeyRound, ServerOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Status } from "./Status";
import { Spinner } from "@/components/ui/spinner";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { useHostOperations } from "./lib/environment";
import { api, projectId } from "@/lib/api";
import type { Snapshot } from "@/lib/api";
import { actionSecrets } from "@/lib/credentials";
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
  const [retirementConfirmation, setRetirementConfirmation] = useState("");
  const [form, setForm] = useState<"adopt" | "bootstrap">();
  const storageKey = "credential-run:" + projectId + ":" + hostId;
  const [runId, setRunId] = useState<number | undefined>(
    () => Number(sessionStorage.getItem(storageKey)) || undefined,
  );
  const base = "hosts/" + hostId;
  const managed = host.metadata.credentials === "managed";
  const operations = useHostOperations(hostId, true, runId, true);
  const received = operations.data?.runs.find((run) => run.id === runId);
  const waiting = Boolean(runId && !received);
  useEffect(() => {
    if (received?.status === "completed") sessionStorage.removeItem(storageKey);
  }, [received, storageKey]);

  function track({ id }: { id: number }) {
    sessionStorage.setItem(storageKey, String(id));
    setRunId(id);
    void queryClient.invalidateQueries({ queryKey: ["host", hostId] });
  }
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
      return api<{ id: number }>(base + "/bootstrap", {
        revision: snapshot.revision,
        endpoint: String(input.get("endpoint")).trim(),
        port: Number(input.get("port")),
        user: String(input.get("user")).trim(),
        fingerprint: String(input.get("fingerprint")).trim(),
        bootstrapKey,
        deployKey,
      });
    },
    onSuccess: track,
  });
  const adoption = useMutation({
    mutationFn: async (fingerprint: string) => {
      const [deployKey] = await actionSecrets(await cue<string>({ action: "new-key" }));
      return api<{ id: number }>(base + "/adopt", {
        revision: snapshot.revision,
        deployKey,
        fingerprint,
      });
    },
    onSuccess: track,
  });
  const current = operations.data?.runs[0];
  const pending = waiting || (current && current.status !== "completed");
  const submitting = bootstrap.isPending || adoption.isPending;
  const busy = submitting || waiting;
  function openForm(operation: "adopt" | "bootstrap", open: boolean) {
    if (submitting) return;
    if (open && !pending) {
      bootstrap.reset();
      adoption.reset();
      setRunId(undefined);
      setForm(operation);
    } else if (!open) setForm(undefined);
  }
  const submission = busy && (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner aria-hidden="true" />
      {waiting
        ? "任务 #" + runId + " 已提交，等待 GitHub Actions 确认…"
        : "正在向 GitHub Actions 提交任务…"}
    </p>
  );
  const progress = operations.data?.progress;
  const ready = operations.data?.ready;
  const newestBootstrapped = operations.data?.runs.find(
    (run) => run.title === "bootstrap · " + hostId,
  );
  const newestRetired = operations.data?.runs.find((run) => run.title === "retire · " + hostId);
  const newestAdopted = operations.data?.runs.find((run) => run.title === "adopt · " + hostId);

  const lifecycle = host.metadata.lifecycle;
  let connection = "部署使用此主机的专用 SSH 凭据。";
  if (!managed) {
    if (ready) connection = "专用 SSH 凭据已就绪，合并迁移变更后生效。";
    else if (newestAdopted?.conclusion === "success")
      connection = "新 SSH 密钥已通过验证，等待确认。";
    else connection = "部署使用仓库级 SSH 凭据。";
  } else if (lifecycle === "pending") {
    if (ready) connection = "部署凭据已就绪，等待启用主机。";
    else if (newestBootstrapped?.conclusion === "success")
      connection = "初始化已完成，等待验证部署凭据。";
    else connection = "等待初始化服务器并配置部署凭据。";
  } else if (lifecycle === "retiring") {
    connection =
      newestRetired?.conclusion === "success"
        ? "服务已停止，等待清理凭据并移除主机。"
        : "主机正在退役。";
  }
  const operation = current?.title.split(" · ")[0];
  const operationNames: Record<string, string> = {
    adopt: "迁移 SSH 凭据",
    bootstrap: "初始化服务器",
    retire: "退役服务器",
    environment: "更新环境变量",
  };
  const showTask = current && !busy && current.conclusion !== "success";
  const runUrl = current?.url ?? progress?.url;

  return (
    <Card>
      <CardHeader>
        <CardTitle>部署连接与运维</CardTitle>
        <CardDescription>{connection}</CardDescription>
        {runUrl && !busy && (
          <CardAction>
            <a
              href={runUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:underline"
            >
              {showTask ? "查看任务" : "最近运行"}
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Issue
          error={
            operations.error || action.error || propose.error || bootstrap.error || adoption.error
          }
        />
        {!form && submission}
        {showTask && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-sm">
              {operationNames[operation ?? ""] ?? "主机任务"}{" "}
              <Status value={current.conclusion ?? current.status} />
            </div>
            {progress?.id === current.id && progress.ageMissing && (
              <Alert>
                <AlertTitle>{hostId} 缺少环境加密工具 age</AlertTitle>
                <AlertDescription>
                  新 SSH 密钥已通过验证。请在 {hostId} 上安装 age，再点击「重试凭据迁移」。
                  <AgeInstall />
                </AlertDescription>
              </Alert>
            )}
            {progress?.id === current.id &&
              progress.jobs.map((job) => (
                <details
                  key={job.id + ":" + current.status}
                  open={current.conclusion !== "success"}
                  className="rounded-lg border px-3 py-2 text-sm"
                >
                  <summary className="cursor-pointer">
                    {job.name} <Status value={job.conclusion ?? job.status} />
                  </summary>
                  <ol className="mt-2 divide-y">
                    {job.steps.map((step) => (
                      <li
                        key={step.number}
                        className="flex items-center justify-between gap-3 py-2"
                      >
                        <span className="min-w-0 wrap-anywhere">{step.name}</span>
                        <Status value={step.conclusion ?? step.status} />
                      </li>
                    ))}
                  </ol>
                </details>
              ))}
          </div>
        )}
        {!managed &&
          (ready ? (
            <div>
              <Button onClick={() => propose.mutate("managed")} disabled={propose.isPending}>
                提交凭据迁移变更
              </Button>
            </div>
          ) : newestAdopted?.conclusion === "success" && !busy ? (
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
              <Dialog
                open={form === "adopt" && !received}
                onOpenChange={(open) => openForm("adopt", open)}
              >
                <DialogTrigger
                  render={<Button variant="outline" disabled={pending || operations.isLoading} />}
                >
                  {newestAdopted?.conclusion === "failure" ? "重试凭据迁移" : "迁移 SSH 凭据"}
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
                      if (busy) return;
                      adoption.mutate(
                        String(new FormData(event.currentTarget).get("fingerprint")).trim(),
                      );
                    }}
                  >
                    <FieldGroup>
                      <HostFingerprintField id="adopt-fingerprint" />
                      <details className="rounded-md border px-3 py-2 text-sm">
                        <summary className="cursor-pointer">迁移前准备：服务器需要 age</summary>
                        <div className="mt-2 text-muted-foreground">
                          age 用于加密环境变量。迁移脚本以 root 运行且可用 apt-get
                          时会自动安装，否则请先在 {hostId} 上安装。
                          <AgeInstall />
                        </div>
                      </details>
                      <Issue error={adoption.error || (waiting && operations.error)} />
                      {submission}
                    </FieldGroup>
                    <DialogFooter>
                      <Button type="submit" disabled={busy}>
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
          (newestBootstrapped?.conclusion === "success" && !busy ? (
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
            <Sheet
              open={form === "bootstrap" && !received}
              onOpenChange={(open) => openForm("bootstrap", open)}
            >
              <SheetTrigger
                render={
                  <Button disabled={bootstrap.isPending || pending || operations.isLoading} />
                }
              >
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
                    if (busy) return;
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
                        aria-describedby="bootstrap-key-help"
                        name="key"
                        rows={5}
                        autoComplete="off"
                        spellCheck={false}
                        required
                      />
                      <FieldDescription id="bootstrap-key-help">
                        粘贴本次初始化专用的 OpenSSH
                        私钥全文。部署密钥验证通过后，工作流会自动撤销服务器上的临时公钥。
                      </FieldDescription>
                      <details className="rounded-md border px-3 py-2 text-sm">
                        <summary className="cursor-pointer">如何生成、授权和撤销密钥？</summary>
                        <div className="mt-3 grid gap-3 text-muted-foreground">
                          <div className="grid gap-1">
                            <strong className="font-medium text-foreground">
                              在自己的电脑上生成
                            </strong>
                            <p>
                              在空目录中运行。此密钥专供无人值守初始化使用，命令会将口令设为空。
                            </p>
                            <code className="select-all rounded bg-muted px-2 py-1.5 text-sm/6 wrap-anywhere">
                              {`ssh-keygen -t ed25519 -N '' -f ./bootstrap-${hostId}`}
                            </code>
                          </div>
                          <div className="grid gap-1">
                            <strong className="font-medium text-foreground">在服务器上授权</strong>
                            <p>
                              通过已有的管理员登录方式，将 <code>bootstrap-{hostId}.pub</code>{" "}
                              的完整一行追加到上方管理员账号的 <code>~/.ssh/authorized_keys</code>
                              。回到这里，粘贴 <code>bootstrap-{hostId}</code>{" "}
                              的全文，包含首尾两行。
                            </p>
                          </div>
                          <div className="grid gap-1">
                            <strong className="font-medium text-foreground">初始化后清理</strong>
                            <p>
                              成功后点击「验证并清理初始化凭据」，删除 GitHub Actions
                              中的临时私钥，再删除本地生成的密钥对。
                            </p>
                            <p>
                              如果中断并决定放弃，请用原有管理员登录方式，从{" "}
                              <code>authorized_keys</code> 删除与本次 <code>.pub</code>{" "}
                              文件匹配的那一行，并从私库的 <code>production</code> 环境删除{" "}
                              <code className="wrap-anywhere">
                                HOMELAB_{hostId.toUpperCase().replaceAll("-", "_")}_BOOTSTRAP_KEY
                              </code>
                              （若已保存）。
                            </p>
                          </div>
                        </div>
                      </details>
                    </Field>
                    <Issue error={bootstrap.error || (waiting && operations.error)} />
                    {submission}
                    <Button type="submit" disabled={busy}>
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
          </div>
        )}
        {managed && host.metadata.lifecycle === "retiring" && (
          <div className="flex flex-wrap gap-2">
            {newestRetired?.conclusion === "success" ? (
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
              <AlertDialog>
                <AlertDialogTrigger render={<Button variant="destructive" disabled={action.isPending || pending} />}>停止服务并撤销密钥</AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader><AlertDialogTitle>立即停止 {hostId} 的服务？</AlertDialogTitle>
                    <AlertDialogDescription>将停止此主机的 Compose 服务{Object.keys(host.services).length ? "（" + Object.keys(host.services).join("、") + "）" : ""}，并撤销部署密钥。数据卷和备份保留。</AlertDialogDescription></AlertDialogHeader>
                  <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={()=>action.mutate({path:"retire",body:{}})}>确认停止并撤销</AlertDialogAction></AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {newestRetired?.conclusion !== "success" &&
              current?.title === "retire · " + hostId &&
              !pending && (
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

function AgeInstall() {
  return (
    <div className="mt-2 grid gap-1.5">
      <span>Debian / Ubuntu 可用管理员账号执行</span>
      <code className="rounded bg-muted px-2 py-1.5 text-sm/6 wrap-anywhere">
        sudo apt-get update &amp;&amp; sudo apt-get install -y age
      </code>
      <span>
        其他系统请用系统包管理器安装 age，确保部署账号可以运行 <code>age-keygen --version</code>。
      </span>
    </div>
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
