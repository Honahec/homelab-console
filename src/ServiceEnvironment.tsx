import { useTranslation } from "react-i18next";
import { projectId } from "./lib/api";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { Host } from "@/lib/cue";
import { useEnvironmentRead, useEnvironmentWrite, useHostOperations } from "@/lib/environment";
import {
  type EnvironmentSource,
  serviceEnvironment,
  servicesUsingHostKey,
} from "@/lib/environment-sources";
import { Pencil } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { EditMark } from "./EditMark";
import { sealEnvironment } from "./lib/credentials";
import { validateInitialValue } from "./lib/dotenv";
import { isOfficialPostgres } from "./lib/initial-environment";
import { MessageError } from "./i18n/message-error";
import { Issue } from "./Controls";
import { useDeploymentSubmissions } from "./lib/deployments";
import { useLocationParams } from "./lib/navigation";

export function ServiceEnvironment({
  hostId,
  host,
  serviceId,
  revision,
  configureHost,
  redeploy,
  stagedVariables,
  stageValue,
  imageSource,
  enrollment,
}: {
  hostId: string;
  host: Host;
  serviceId: string;
  revision: string;
  configureHost: () => void;
  redeploy: ReactNode;
  stagedVariables: string[];
  stageValue: (key: string, payload: string) => Promise<void>;
  imageSource: string;
  enrollment?: string;
}) {
  const { t, i18n } = useTranslation();
  const service = host.services[serviceId];
  const hasServiceEnvFile =
    serviceId !== hostId &&
    Boolean(
      service?.compose.env_file?.some(({ path }) => path === "/srv/homelab/env/" + serviceId + ".env"),
    );
  const variables = service
    ? serviceEnvironment(host, hostId, serviceId)
    : new Map<string, EnvironmentSource[]>();
  const files = new Map<string, Set<string>>();
  for (const bindings of variables.values()) {
    for (const { file, key } of bindings) {
      if (!file) continue;
      const keys = files.get(file);
      if (keys) keys.add(key);
      else files.set(file, new Set([key]));
    }
  }
  if (hasServiceEnvFile) {
    const keys = files.get(serviceId);
    if (keys) keys.add("*");
    else files.set(serviceId, new Set(["*"]));
  }
  for (const key of stagedVariables) variables.set(key, [{ key, file: serviceId }]);
  const managed = host.metadata.credentials === "managed" && host.metadata.lifecycle === "active";
  const hasFile =
    hasServiceEnvFile || [...variables.values()].some((sources) => sources.some((source) => source.file));
  const [selected, select] = useState<{ name: string; key?: string; draft?: boolean }>();
  const sources = selected ? (variables.get(selected.name) ?? []) : [];
  const target = sources.find((source) => source.key === selected?.key);
  const affectedServices =
    target?.file === hostId ? servicesUsingHostKey(host, hostId, target.key) : [];
  const receipt =
    "env-run:" + projectId + ":" + hostId + ":" + serviceId + (enrollment ? ":" + enrollment : "");
  const [runId, setRunId] = useState<number | undefined>(
    () => Number(sessionStorage.getItem(receipt)) || undefined,
  );
  const showing = useLocationParams().get("section") === "environment";
  const operations = useHostOperations(hostId, showing && managed && hasFile, runId);
  const ready = managed && operations.data?.ready && !!operations.data.recipient;
  const read = useEnvironmentRead(hostId, revision);
  const write = useEnvironmentWrite(hostId, revision, receipt, operations.data?.recipient);
  const draft = useMutation({
    mutationFn: (work: Promise<void>) => work,
    onSuccess: () => select(undefined),
  });
  const pending = write.isPending || draft.isPending;
  async function updateDraft(key: string, value: string) {
    if (!operations.data?.recipient) throw new MessageError("environment.missingRecipient");
    if (!stagedVariables.includes(key)) throw new MessageError("workspace.staleDraft");
    validateInitialValue(value);
    const payload = await sealEnvironment(operations.data.recipient, {
      host: hostId,
      file: serviceId,
      key,
      value,
    });
    await stageValue(key, payload);
  }
  const run = operations.data?.runs.find((item) => item.id === runId);
  const writeRunning = runId !== undefined && run?.status !== "completed";
  const submissions = useDeploymentSubmissions();
  const redeployed =
    run?.status === "completed" && run.conclusion === "success" &&
    (operations.data?.redeployed || submissions.some((item) =>
      item.target?.host === hostId && item.id > run.id &&
      item.submittedAt >= Date.parse(run.updatedAt ?? ""),
    ));

  useEffect(() => {
    if (!redeployed) return;
    if (sessionStorage.getItem(receipt) === String(runId)) {
      sessionStorage.removeItem(receipt);
    }
    // oxlint-disable-next-line react/set-state-in-effect -- Clear the tracked receipt when GitHub reports a deployment.
    setRunId((current) => current === runId ? undefined : current);
  }, [redeployed, receipt, runId]);

  const valueOf = ({ file, key }: EnvironmentSource) =>
    file ? read.values?.[file]?.[key] : undefined;

  const discoveredServiceKeys = hasServiceEnvFile && read.values?.[serviceId]
    ? Object.keys(read.values[serviceId]).filter((key) => !variables.has(key)).sort()
    : [];
  const totalItems = variables.size + discoveredServiceKeys.length;

  function renderValue(value: string | null | undefined) {
    if (value) return <code className="wrap-anywhere whitespace-pre-wrap text-sm/5">{value}</code>;
    return (
      <span className="text-sm text-muted-foreground">
        {t(
          value === ""
            ? "environment.emptyValue"
            : value === null
              ? "environment.unsetValue"
              : "environment.pendingDeclaration",
        )}
      </span>
    );
  }

  return (
    <section className="flex flex-col gap-3" aria-label={t("environment.environmentVariables")}>
      {totalItems === 0 && (
        <p className="text-sm text-muted-foreground">
          {t(hasServiceEnvFile ? "environment.undeclaredFileHint" : "environment.empty")}
        </p>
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
      {ready && files.size > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            variant="outline"
            size="sm"
            disabled={read.pending || (run && writeRunning)}
            onClick={() =>
              read.load(Object.fromEntries([...files].map(([file, keys]) => [file, [...keys]])))
            }
          >
            {read.pending && <Spinner data-icon="inline-start" aria-hidden />}
            {t(
              read.pending
                ? "environment.readingValues"
                : read.values
                  ? "environment.reloadValues"
                  : "environment.readValues",
            )}
          </Button>
          <span role="status" className="sr-only">
            {read.pending
              ? t("environment.readingValues")
              : read.values && t("environment.valuesLoaded")}
          </span>
          {read.url && (
            <a
              href={read.url}
              target="_blank"
              rel="noreferrer"
              className="text-sm underline underline-offset-4"
            >
              {t("environment.viewReadRun")}
            </a>
          )}
        </div>
      )}
      <Issue error={read.error} />
      {totalItems > 0 && (
        <ul className="@container divide-y rounded-lg border">
          {[...variables].map(([name, bindings]) => {
            const staged = stagedVariables.includes(name);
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
            const literal =
              bindings.length === 0 ? service?.compose.environment?.[name] : undefined;
            return (
              <li
                key={name}
                className="grid min-h-14 grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-3 px-3 py-2"
              >
                <div className="grid gap-x-4 gap-y-1 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] @lg:items-center">
                  <div className="flex min-w-0 flex-col">
                    <div className="flex min-w-0 items-center gap-1">
                      <code className="wrap-anywhere text-sm/5 font-medium">{name}</code>
                      {staged && <EditMark state="staged" icon={Pencil} />}
                    </div>
                    <span className="text-sm/5 text-muted-foreground">{sourceLabel}</span>
                  </div>
                  {literal !== undefined && renderValue(literal.replaceAll("$$", "$"))}
                  {read.values && !staged && writable.length > 0 && (
                    <div className="flex min-w-0 flex-col gap-1">
                      {bindings.map((binding) => (
                        <div key={binding.key} className="flex min-w-0 flex-col">
                          {(bindings.length > 1 || binding.key !== name) && (
                            <code className="wrap-anywhere text-xs text-muted-foreground">
                              {binding.key}
                            </code>
                          )}
                          {binding.file ? (
                            renderValue(valueOf(binding))
                          ) : (
                            <span className="text-sm text-muted-foreground">
                              {t("environment.undeclared")}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {writable.length > 0 && (
                  <Button
                    variant="link"
                    size="sm"
                    className="justify-self-end underline"
                    disabled={!ready || read.pending}
                    aria-label={t("environment.editValueForName", { name })}
                    onClick={() => {
                      write.reset();
                      draft.reset();
                      select({
                        name,
                        draft: staged,
                        key: bindings.length === 1 ? writable[0].key : undefined,
                      });
                    }}
                  >
                    {t("environment.editValue")}
                  </Button>
                )}
              </li>
            );
          })}
          {discoveredServiceKeys.map((name) => (
            <li
              key={"host:" + name}
              className="grid min-h-14 grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-3 px-3 py-2"
            >
              <div className="grid gap-x-4 gap-y-1 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] @lg:items-center">
                <div className="flex min-w-0 flex-col">
                  <code className="wrap-anywhere text-sm/5 font-medium">{name}</code>
                  <span className="text-sm/5 text-muted-foreground">
                    {t("environment.undeclaredServiceVariable")}
                  </span>
                </div>
                {renderValue(read.values?.[serviceId]?.[name])}
              </div>
            </li>
          ))}
        </ul>
      )}
      {runId !== undefined && !redeployed && (
        <p role="status" className="text-sm">
          {writeRunning
            ? t("environment.writeSubmitted", { runId })
            : run?.conclusion === "success"
              ? t("environment.writeSucceeded", { runId })
              : t("environment.writeFailed", { runId })}
        </p>
      )}
      {run?.status === "completed" && run.conclusion === "success" && !redeployed && redeploy}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open && !pending) {
            write.reset();
            select(undefined);
          }
        }}
      >
        {selected && (
          <DialogContent
            showCloseButton={!pending}
            className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
          >
            <DialogHeader>
              <DialogTitle className="break-all pr-6">
                {t("environment.editValueForName", { name: selected.name })}
              </DialogTitle>
            </DialogHeader>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!target?.file) return;
                if (selected.draft) {
                  draft.mutate(
                    updateDraft(
                      selected.name,
                      String(new FormData(event.currentTarget).get("value") ?? ""),
                    ),
                  );
                  return;
                }
                write.submit(event.currentTarget, target.file, target.key, ({ id }) => {
                  read.clear();
                  setRunId(id);
                  select(undefined);
                });
              }}
            >
              <FieldGroup>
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
                  <FieldLabel htmlFor="service-env-value">
                    {sources.length === 1 && target?.file === hostId && target.key !== selected.name
                      ? t("environment.newHostValue", { key: target.key })
                      : t("environment.newValue")}
                  </FieldLabel>
                  <Textarea
                    key={selected.key}
                    id="service-env-value"
                    defaultValue={target && !selected.draft ? (valueOf(target) ?? "") : ""}
                    required={
                      selected.draft &&
                      selected.name === "POSTGRES_PASSWORD" &&
                      isOfficialPostgres(imageSource)
                    }
                    name="value"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    rows={2}
                    onChange={() => {
                      if (write.isError) write.reset();
                    }}
                    maxLength={8192}
                    disabled={!target?.file || pending}
                  />
                </Field>
              </FieldGroup>
              {affectedServices.length > 0 && (
                <div aria-live="polite" className="flex flex-col gap-1 text-sm">
                  <span className="text-muted-foreground">{t("environment.affectedServices")}</span>
                  <span className="wrap-anywhere font-mono">
                    {new Intl.ListFormat(i18n.language).format(affectedServices)}
                  </span>
                </div>
              )}
              <Issue error={selected.draft ? draft.error : write.error} />
              <DialogFooter>
                <Button type="submit" disabled={!target?.file || !ready || pending}>
                  {pending
                    ? t("environment.submitting")
                    : selected.draft
                      ? t("controls.stageChanges")
                      : write.canRetry
                        ? t("environment.retryWrite")
                        : t("environment.writeValue")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
