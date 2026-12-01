import { projectId } from "./lib/api";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Input } from "@/components/ui/input";
import type { Host } from "@/lib/cue";
import { useEnvironmentWrite, useHostOperations } from "@/lib/environment";
import { serviceEnvironment, servicesUsingHostKey } from "@/lib/environment-sources";
import { Issue } from "./Controls";

export function ServiceEnvironment({
  hostId,
  host,
  serviceId,
  revision,
  configureHost,
  redeploy,
}: {
  hostId: string;
  host: Host;
  serviceId: string;
  revision: string;
  configureHost: () => void;
  redeploy: ReactNode;
}) {
  const variables = serviceEnvironment(host, hostId, serviceId);
  const managed = host.metadata.credentials === "managed" && host.metadata.lifecycle === "active";
  const hasFile = [...variables.values()].some((sources) => sources.some((source) => source.file));
  const [selected, select] = useState<{ name: string; key?: string }>();
  const sources = selected ? (variables.get(selected.name) ?? []) : [];
  const target = sources.find((source) => source.key === selected?.key);
  const affectedServices =
    target?.file === hostId ? servicesUsingHostKey(host, hostId, target.key) : [];
  const receipt = "env-run:" + projectId + ":" + hostId + ":" + serviceId;
  const [runId, setRunId] = useState<number | undefined>(
    () => Number(sessionStorage.getItem(receipt)) || undefined,
  );
  const operations = useHostOperations(hostId, managed && hasFile, runId);
  const ready = managed && operations.data?.ready && !!operations.data.recipient;
  const write = useEnvironmentWrite(hostId, revision, receipt, operations.data?.recipient);
  const run = operations.data?.runs.find((item) => item.id === runId);
  return (
    <section className="flex flex-col gap-3" aria-label="环境变量">
      {variables.size === 0 && (
        <p className="text-sm text-muted-foreground">此服务未声明环境变量。</p>
      )}
      {hasFile && !ready && !operations.error && (
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
          {managed && operations.isLoading ? (
            "正在检查主机加密密钥…"
          ) : (
            <>
              <span>
                {host.metadata.credentials !== "managed"
                  ? "此主机正在使用仓库级 SSH 凭据。"
                  : host.metadata.lifecycle !== "active"
                    ? "此主机尚未启用环境变量写入。"
                    : "此主机尚未登记环境加密密钥。"}
              </span>
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 underline"
                onClick={configureHost}
              >
                {host.metadata.credentials !== "managed" ? "配置 SSH 凭据" : "查看主机配置"}
              </Button>
            </>
          )}
        </div>
      )}
      <Issue error={operations.error} />
      {variables.size > 0 && (
        <ul className="@container divide-y rounded-lg border">
          {[...variables].map(([name, bindings]) => {
            const writable = bindings.filter((binding) => binding.file);
            let sourceLabel = "Compose 固定值";
            if (bindings.length) {
              if (!writable.length) sourceLabel = "主机变量未声明";
              else sourceLabel = writable[0].file === hostId ? "主机变量" : "服务变量";
            }
            return (
              <li
                key={name}
                className="grid min-h-14 grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3 px-3 py-2"
              >
                <div className="grid gap-x-4 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @lg:items-center">
                  <code className="wrap-anywhere text-sm/5 font-medium">{name}</code>
                  <span className="text-sm/5 text-muted-foreground">{sourceLabel}</span>
                </div>
                {writable.length > 0 && (
                  <Button
                    variant="link"
                    size="sm"
                    className="justify-self-end underline"
                    disabled={!ready}
                    aria-label={"设置 " + name + " 的新值"}
                    onClick={() => {
                      write.reset();
                      select({ name, key: bindings.length === 1 ? writable[0].key : undefined });
                    }}
                  >
                    设置新值
                  </Button>
                )}
              </li>
            );
          })}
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
          if (!open && !write.isPending) {
            write.reset();
            select(undefined);
          }
        }}
      >
        {selected && (
          <DialogContent
            showCloseButton={!write.isPending}
            className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
          >
            <DialogHeader>
              <DialogTitle className="break-all pr-6">设置 {selected.name} 的新值</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {sources.length > 1
                  ? "选择要更新的主机变量。"
                  : target?.file === hostId
                    ? "更新主机变量 " + target.key
                    : "新值在浏览器中加密，主机解密后写入环境文件。"}
              </DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!target?.file) return;
                write.submit(event.currentTarget, target.file, target.key, ({ id }) => {
                  setRunId(id);
                  select(undefined);
                });
              }}
            >
              {sources.length > 1 && (
                <RadioGroup
                  aria-label="要更新的主机变量"
                  value={selected.key ?? ""}
                  disabled={write.isPending}
                  onValueChange={(key) => {
                    write.reset();
                    select({ name: selected.name, key });
                  }}
                >
                  {sources.map((source) => (
                    <label key={source.key} className="flex items-center gap-2 text-sm">
                      <RadioGroupItem value={source.key} disabled={!source.file} />
                      <code className="wrap-anywhere">{source.key}</code>
                      {!source.file && (
                        <span className="text-sm text-muted-foreground">未声明</span>
                      )}
                    </label>
                  ))}
                </RadioGroup>
              )}
              <Field>
                <FieldLabel htmlFor="service-env-value">新值</FieldLabel>
                <Input
                  key={selected.key}
                  id="service-env-value"
                  type="text"
                  name="value"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={() => { if (write.isError) write.reset(); }}
                  maxLength={8192}
                  disabled={!target?.file || write.isPending}
                />
                {sources.some((source) => source.file === hostId) && (
                  <FieldDescription>新值在浏览器中加密，主机解密后写入环境文件。</FieldDescription>
                )}
              </Field>
              {affectedServices.length > 0 && (
                <div aria-live="polite" className="flex flex-col gap-1 text-sm">
                  <span className="text-muted-foreground">受影响的服务</span>
                  <span className="wrap-anywhere font-mono">{affectedServices.join("、")}</span>
                </div>
              )}
              <Issue error={write.error} />
              <DialogFooter>
                <Button type="submit" disabled={!target?.file || !ready || write.isPending}>
                  {write.isPending ? "正在提交…" : write.canRetry ? "重试写入" : "加密并写入"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
