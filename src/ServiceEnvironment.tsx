import { useTranslation } from "react-i18next";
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
  hasStagedVariables,
}: {
  hostId: string;
  host: Host;
  serviceId: string;
  revision: string;
  configureHost: () => void;
  redeploy: ReactNode;
  hasStagedVariables: boolean;
}) {
  const { t, i18n } = useTranslation();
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
    <section className="flex flex-col gap-3" aria-label={t("environment.environmentVariables")}>
      {variables.size === 0 && !hasStagedVariables && (
        <p className="text-sm text-muted-foreground">{t("environment.empty")}</p>
      )}
      {hasFile && !ready && !operations.error && (
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
          {managed && operations.isLoading ? (
            t("environment.checkingHostEncryptionKey")
          ) : (
            <>
              <span>
                {host.metadata.credentials !== "managed"
                  ? t("environment.repositoryCredentials")
                  : host.metadata.lifecycle !== "active"
                    ? t("environment.writesDisabled")
                    : t("environment.noRecipient")}
              </span>
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 underline"
                onClick={configureHost}
              >
                {host.metadata.credentials !== "managed"
                  ? t("environment.configureSshCredentials")
                  : t("environment.viewHostSettings")}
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
            let sourceLabel = t("environment.composeLiteral");
            if (bindings.length) {
              if (!writable.length) sourceLabel = t("environment.undeclaredHostVariable");
              else
                sourceLabel =
                  writable[0].file === hostId
                    ? t("environment.hostVariable")
                    : t("environment.serviceVariable");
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
                    aria-label={t("environment.setANewValueForName", { name })}
                    onClick={() => {
                      write.reset();
                      select({ name, key: bindings.length === 1 ? writable[0].key : undefined });
                    }}
                  >
                    {t("environment.setNewValue")}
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
            ? t("environment.writeSubmitted", { runId })
            : run.conclusion === "success"
              ? t("environment.writeSucceeded", { runId })
              : t("environment.writeFailed", { runId })}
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
              <DialogTitle className="break-all pr-6">
                {t("environment.setANewValueForName", { name: selected.name })}
              </DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {sources.length > 1
                  ? t("environment.selectTheHostVariableToUpdate")
                  : target?.file === hostId
                    ? t("environment.updateHostVariableKey", { key: target.key })
                    : t("environment.encryptionHelp")}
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
                  aria-label={t("environment.hostVariableToUpdate")}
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
                        <span className="text-sm text-muted-foreground">
                          {t("environment.undeclared")}
                        </span>
                      )}
                    </label>
                  ))}
                </RadioGroup>
              )}
              <Field>
                <FieldLabel htmlFor="service-env-value">{t("environment.newValue")}</FieldLabel>
                <Input
                  key={selected.key}
                  id="service-env-value"
                  type="text"
                  name="value"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={() => {
                    if (write.isError) write.reset();
                  }}
                  maxLength={8192}
                  disabled={!target?.file || write.isPending}
                />
                {sources.some((source) => source.file === hostId) && (
                  <FieldDescription>{t("environment.encryptionHelp")}</FieldDescription>
                )}
              </Field>
              {affectedServices.length > 0 && (
                <div aria-live="polite" className="flex flex-col gap-1 text-sm">
                  <span className="text-muted-foreground">{t("environment.affectedServices")}</span>
                  <span className="wrap-anywhere font-mono">
                    {new Intl.ListFormat(i18n.language).format(affectedServices)}
                  </span>
                </div>
              )}
              <Issue error={write.error} />
              <DialogFooter>
                <Button type="submit" disabled={!target?.file || !ready || write.isPending}>
                  {write.isPending
                    ? t("environment.submitting")
                    : write.canRetry
                      ? t("environment.retryWrite")
                      : t("environment.encryptAndWrite")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
