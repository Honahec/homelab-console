import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { Host } from "@/lib/cue";
import { useEnvironmentWrite, useHostOperations } from "@/lib/environment";
import { serviceEnvironment } from "@/lib/environment-sources";
import { Issue } from "./Controls";

export function ServiceEnvironment({
  hostId,
  host,
  serviceId,
  revision,
  redeploy,
}: {
  hostId: string;
  host: Host;
  serviceId: string;
  revision: string;
  redeploy: ReactNode;
}) {
  const variables = serviceEnvironment(host, hostId, serviceId);
  const managed = host.metadata.credentials === "managed" && host.metadata.lifecycle === "active";
  const hasFile = [...variables.values()].some((sources) => sources.some((source) => source.file));
  const [selected, select] = useState<{ name: string; key: string; file: string }>();
  const [runId, setRunId] = useState<number>();
  const operations = useHostOperations(hostId, managed && hasFile, runId);
  const ready = managed && operations.data?.ready && !!operations.data.recipient;
  const write = useEnvironmentWrite(hostId, revision, operations.data?.recipient);
  const run = operations.data?.runs.find((item) => item.id === runId);
  return (
    <section className="mb-5 flex flex-col gap-3" aria-label="环境变量">
      <h3 className="text-sm font-medium">环境变量</h3>
      {variables.size === 0 && (
        <p className="text-sm text-muted-foreground">此服务未声明环境变量。</p>
      )}
      {hasFile && !ready && !operations.error && (
        <p className="text-sm text-muted-foreground">
          {managed && operations.isLoading
            ? "正在检查主机加密密钥…"
            : "设置新值需要已启用的托管主机和环境加密密钥。"}
        </p>
      )}
      <Issue error={operations.error} />
      {variables.size > 0 && (
        <ul className="@container divide-y rounded-lg border">
          {[...variables].map(([name, sources]) => (
            <li
              key={name}
              className="grid gap-x-4 gap-y-1 px-3 py-2 @lg:grid-cols-[minmax(0,2fr)_minmax(0,5fr)] @lg:items-center"
            >
              <code className="wrap-anywhere text-sm/5 font-medium">{name}</code>
              <div className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3 gap-y-1">
                {sources.length === 0 && (
                  <span className="flex min-h-8 text-xs/4 text-muted-foreground @lg:items-center">
                    Compose 固定值 · 通过配置变更修改
                  </span>
                )}
                {sources.map(({ key, file }) => (
                  <div
                    key={key}
                    className="col-span-full grid min-h-8 grid-cols-subgrid items-center"
                  >
                    <span className="self-start wrap-anywhere text-xs/4 text-muted-foreground @lg:self-center">
                      {file
                        ? (file === hostId ? "主机文件" : "服务文件") + " · " + file + ".env"
                        : "主机引用 · 未声明"}
                      {(file === hostId || key !== name || !file) && " → " + key}
                    </span>
                    {file && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="justify-self-end"
                        disabled={!ready}
                        aria-label={name + " · 设置 " + key + " 的新值"}
                        onClick={() => {
                          write.reset();
                          select({ name, key, file });
                        }}
                      >
                        设置新值
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {runId !== undefined && (
        <p role="status" className="text-sm">
          {run?.status !== "completed"
            ? "已提交写入任务 #" + runId + "，等待结果。"
            : run.conclusion === "success"
              ? "任务 #" + runId + " 已写入环境文件。重新部署后，新值会应用到容器。"
              : "任务 #" + runId + " 未成功，请检查主机运维记录后重试。"}
        </p>
      )}
      {run?.status === "completed" && run.conclusion === "success" && redeploy}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open && !write.isPending) select(undefined);
        }}
      >
        {selected && (
          <DialogContent showCloseButton={!write.isPending}>
            <DialogHeader>
              <DialogTitle className="break-all pr-6">设置 {selected.name} 的新值</DialogTitle>
              <DialogDescription className="break-all">
                写入 {selected.file}.env → {selected.key}
              </DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                write.submit(event.currentTarget, selected.file, selected.key, ({ id }) => {
                  setRunId(id);
                  select(undefined);
                });
              }}
            >
              <Field>
                <FieldLabel htmlFor="service-env-value">新值</FieldLabel>
                <Input
                  id="service-env-value"
                  type="password"
                  name="value"
                  autoComplete="new-password"
                  maxLength={8192}
                  disabled={write.isPending}
                />
                <FieldDescription>
                  新值将在浏览器中加密。
                  {selected.file === hostId
                    ? "所有引用该主机变量的服务都会受影响。"
                    : "文件中缺少此键时会自动追加。"}
                </FieldDescription>
              </Field>
              <Issue error={write.error} />
              <DialogFooter>
                <Button type="submit" disabled={!ready || write.isPending}>
                  {write.isPending ? "正在提交…" : "加密并写入"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
