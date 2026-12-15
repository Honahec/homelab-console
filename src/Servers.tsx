import { hostEnrollment } from "../shared/host-enrollment";
import { MessageError } from "@/i18n/message-error";
import { Trans, useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Cable, CheckCircle2, Plus, KeyRound, ServerOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { cue, imageProxyPattern, options } from "@/lib/cue";
import type { Host } from "@/lib/cue";
import { EnumField, Issue } from "./Controls";
import { FieldHelp } from "./ServiceSettingsHelp";

export function AddHost({
  snapshot,
  onChange,
}: {
  snapshot: Snapshot;
  onChange: (number: number) => void;
}) {
  const { t } = useTranslation();
  const [profile, setProfile] = useState(
    options.bootstrap.find((value) => value !== "existing") ?? "",
  );
  const supportsImageDelivery = /\bimageDelivery\s*:/.test(
    snapshot.files["homelab-schema.cue"] ?? snapshot.files["config/schema.cue"] ?? "",
  );
  const supportsImageProxy = /\bimageProxy\?\s*:/.test(
    snapshot.files["homelab-schema.cue"] ?? "",
  );
  const [imageDelivery, setImageDelivery] = useState(options.imageDelivery[0] ?? "ssh");
  const [imageProxy, setImageProxy] = useState("");
  const imageDeliveryLabels: Record<string, string> = {
    ssh: t("workspace.imageDeliverySsh"),
    direct: t("workspace.imageDeliveryDirect"),
  };
  const add = useMutation({
    mutationFn: async (data: FormData) => {
      const host = String(data.get("id") ?? "").trim();
      const name = String(data.get("name") ?? "").trim();
      const email = String(data.get("email") ?? "").trim();
      const path = "config/" + host + ".cue";
      if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(host) || host.length > 32 || snapshot.files[path]) {
        throw new MessageError("hosts.enterAUniqueValidHostIdOfUp");
      }
      const trimmedProxy = imageProxy.trim();
      if (
        supportsImageProxy &&
        imageDelivery === "direct" &&
        trimmedProxy &&
        !imageProxyPattern.test(trimmedProxy)
      ) {
        throw new MessageError("workspace.invalidImageProxy");
      }
      const config = {
        metadata: {
          name,
          lifecycle: "pending",
          credentials: "managed",
          bootstrap: profile,
          ...(supportsImageDelivery ? { imageDelivery } : {}),
          ...(supportsImageProxy && imageDelivery === "direct" && trimmedProxy
            ? { imageProxy: trimmedProxy }
            : {}),
        },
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
        {t("hosts.addServer")}
      </SheetTrigger>
      <SheetContent className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{t("hosts.addServer")}</SheetTitle>
          <SheetDescription>{t("hosts.addHostDescription")}</SheetDescription>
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
              <FieldLabel htmlFor="new-host-id">{t("hosts.hostId")}</FieldLabel>
              <Input
                id="new-host-id"
                name="id"
                required
                maxLength={32}
                placeholder={t("hosts.eGTokyo2")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-host-name">{t("hosts.displayName")}</FieldLabel>
              <Input id="new-host-name" name="name" required />
            </Field>
            <EnumField
              label={t("hosts.operatingSystem")}
              value={profile}
              values={options.bootstrap.filter((value) => value !== "existing")}
              change={setProfile}
            />
            {supportsImageDelivery && (
              <EnumField
                label={t("workspace.imageDelivery")}
                help={<FieldHelp field="imageDelivery" />}
                value={imageDelivery}
                values={options.imageDelivery}
                labels={imageDeliveryLabels}
                change={setImageDelivery}
              />
            )}
            {supportsImageProxy && imageDelivery === "direct" && (
              <Field>
                <div className="flex items-center gap-1">
                  <FieldLabel htmlFor="new-host-image-proxy">
                    {t("workspace.imageProxy")}
                  </FieldLabel>
                  <FieldHelp field="imageProxy" />
                </div>
                <Input
                  id="new-host-image-proxy"
                  name="imageProxy"
                  value={imageProxy}
                  placeholder={t("workspace.imageProxyPlaceholder")}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(event) => setImageProxy(event.target.value)}
                />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="new-host-email">{t("hosts.caddyCertificateEmail")}</FieldLabel>
              <Input id="new-host-email" name="email" type="email" required />
            </Field>
            <Issue error={add.error} />
            <Button type="submit" disabled={add.isPending}>
              {t("hosts.createInventoryChange")}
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
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [retirementConfirmation, setRetirementConfirmation] = useState("");
  const [form, setForm] = useState<"adopt" | "bootstrap" | "tunnel">();
  const enrollment = hostEnrollment(snapshot.files["config/" + hostId + ".cue"]);
  const storageKey = "credential-run:" + projectId + ":" + hostId + (enrollment ? ":" + enrollment : "");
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
        throw new MessageError("hosts.invalidBootstrapKey");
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
  const tunnelSetup = useMutation({
    mutationFn: async (input: FormData) => {
      const accountId = String(input.get("accountId") ?? "").trim();
      const apiToken = String(input.get("apiToken") ?? "").trim();
      const workerName = String(input.get("workerName") ?? "").trim();
      return api<{ id: number }>(base + "/tunnel/setup", {
        revision: snapshot.revision,
        accountId,
        apiToken,
        ...(workerName ? { workerName } : {}),
      });
    },
    onSuccess: (result) => {
      setForm(undefined);
      track(result);
    },
  });
  const current = operations.data?.runs[0];
  const pending = waiting || (current && current.status !== "completed");
  const submitting = bootstrap.isPending || adoption.isPending || tunnelSetup.isPending;
  const busy = submitting || waiting;
  function openForm(operation: "adopt" | "bootstrap" | "tunnel", open: boolean) {
    if (submitting) return;
    if (open && !pending) {
      bootstrap.reset();
      adoption.reset();
      tunnelSetup.reset();
      setRunId(undefined);
      setForm(operation);
    } else if (!open) setForm(undefined);
  }
  const submission = busy && (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner aria-hidden="true" />
      {waiting ? t("hosts.jobSubmitted", { runId }) : t("hosts.submittingJobToGithubActions")}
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
  let connection = t("hosts.managedConnection");
  if (!managed) {
    if (ready) connection = t("hosts.migrationReady");
    else if (newestAdopted?.conclusion === "success") connection = t("hosts.keyVerified");
    else connection = t("hosts.repositoryConnection");
  } else if (lifecycle === "pending") {
    if (ready) connection = t("hosts.activationPending");
    else if (newestBootstrapped?.conclusion === "success")
      connection = t("hosts.verifyCredentials");
    else connection = t("hosts.bootstrapPending");
  } else if (lifecycle === "retiring") {
    connection =
      newestRetired?.conclusion === "success"
        ? t("hosts.retirementCleanup")
        : t("hosts.thisHostIsBeingRetired");
  }
  const operation = current?.title.split(" · ")[0];
  const operationNames: Record<string, string> = {
    adopt: t("hosts.migrateSshCredentials"),
    bootstrap: t("hosts.initializeServer"),
    retire: t("hosts.retireServer"),
    environment: t("hosts.updateEnvironmentVariables"),
    "setup-tunnel": t("hosts.configureTunnel"),
  };
  const tunnel = operations.data?.tunnel;
  const showTask = current && !busy && current.conclusion !== "success";
  const runUrl = current?.url ?? progress?.url;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("hosts.operations")}</CardTitle>
        <CardDescription>{connection}</CardDescription>
        {runUrl && !busy && (
          <CardAction>
            <a
              href={runUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:underline"
            >
              {showTask ? t("hosts.viewJob") : t("hosts.recentRuns")}
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Issue
          error={
            operations.error ||
            action.error ||
            propose.error ||
            bootstrap.error ||
            adoption.error ||
            tunnelSetup.error
          }
        />
        {!form && submission}
        {showTask && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-sm">
              {operationNames[operation ?? ""] ?? t("hosts.hostJob")}{" "}
              <Status value={current.conclusion ?? current.status} />
            </div>
            {progress?.id === current.id && progress.ageMissing && (
              <Alert>
                <AlertTitle>{t("hosts.missingAgeTitle", { hostId })}</AlertTitle>
                <AlertDescription>
                  {t("hosts.missingAgeDescription", { hostId })}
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
                {t("hosts.submitCredentialMigrationChange")}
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
                {t("hosts.confirmSshVerification")}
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
                  {newestAdopted?.conclusion === "failure"
                    ? t("hosts.retryCredentialMigration")
                    : t("hosts.migrateSshCredentials")}
                </DialogTrigger>
                <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
                  <DialogHeader className="pr-8">
                    <DialogTitle>
                      {t("hosts.migrateSshCredentialsForHostid", { hostId })}
                    </DialogTitle>
                    <DialogDescription>{t("hosts.migrationDescription")}</DialogDescription>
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
                        <summary className="cursor-pointer">
                          {t("hosts.migrationPrerequisites")}
                        </summary>
                        <div className="mt-2 text-muted-foreground">
                          {t("hosts.installAgeBeforeMigration", { hostId })}
                          <AgeInstall />
                        </div>
                      </details>
                      <Issue error={adoption.error || (waiting && operations.error)} />
                      {submission}
                    </FieldGroup>
                    <DialogFooter>
                      <Button type="submit" disabled={busy}>
                        {t("hosts.verifyAndRegisterNewKey")}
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
                {t("hosts.verifyAndCleanUp")}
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
                {t("hosts.initializeServer")}
              </SheetTrigger>
              <SheetContent className="overflow-y-auto">
                <SheetHeader>
                  <SheetTitle>{t("hosts.initializeHostid", { hostId })}</SheetTitle>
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
                      <FieldLabel htmlFor="ssh-host">{t("hosts.sshAddress")}</FieldLabel>
                      <Input id="ssh-host" name="endpoint" required />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="ssh-port">{t("hosts.port")}</FieldLabel>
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
                      <FieldLabel htmlFor="ssh-user">{t("hosts.administratorAccount")}</FieldLabel>
                      <Input id="ssh-user" name="user" defaultValue="root" required />
                    </Field>
                    <HostFingerprintField id="ssh-fingerprint" />
                    <Field>
                      <FieldLabel htmlFor="bootstrap-key">
                        {t("hosts.oneTimeAdministratorPrivateKey")}
                      </FieldLabel>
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
                        {t("hosts.bootstrapKeyHelp")}
                      </FieldDescription>
                      <details className="rounded-md border px-3 py-2 text-sm">
                        <summary className="cursor-pointer">{t("hosts.bootstrapGuide")}</summary>
                        <div className="mt-3 grid gap-3 text-muted-foreground">
                          <div className="grid gap-1">
                            <strong className="font-medium text-foreground">
                              {t("hosts.generateTheKeyOnYourComputer")}
                            </strong>
                            <p>{t("hosts.generateKeyHelp")}</p>
                            <code className="select-all rounded bg-muted px-2 py-1.5 text-sm/6 wrap-anywhere">
                              {`ssh-keygen -t ed25519 -N '' -f ./bootstrap-${hostId}`}
                            </code>
                          </div>
                          <div className="grid gap-1">
                            <strong className="font-medium text-foreground">
                              {t("hosts.authorizeTheKeyOnTheServer")}
                            </strong>
                            <p>
                              <Trans
                                i18nKey="hosts.authorizeKey"
                                values={{ hostId }}
                                components={{ file: <code /> }}
                              />
                            </p>
                          </div>
                          <div className="grid gap-1">
                            <strong className="font-medium text-foreground">
                              {t("hosts.cleanUpAfterInitialization")}
                            </strong>
                            <p>{t("hosts.cleanupKeyHelp")}</p>
                            <p>
                              <Trans
                                i18nKey="hosts.abandonBootstrap"
                                values={{
                                  secret:
                                    "HOMELAB_" +
                                    hostId.toUpperCase().replaceAll("-", "_") +
                                    "_BOOTSTRAP_KEY",
                                }}
                                components={{ file: <code className="wrap-anywhere" /> }}
                              />
                            </p>
                          </div>
                        </div>
                      </details>
                    </Field>
                    <Issue error={bootstrap.error || (waiting && operations.error)} />
                    {submission}
                    <Button type="submit" disabled={busy}>
                      {t("hosts.connectAndInitialize")}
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
              {t("hosts.submitActivationChange")}
            </Button>
          </div>
        )}
        {managed && host.metadata.lifecycle === "active" && (
          <div className="flex flex-col gap-3">
            {ready && tunnel?.configured && (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Badge variant="secondary" className="gap-1.5 font-normal">
                  <CheckCircle2 aria-hidden="true" className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                  {t("hosts.tunnelEnabled")}
                </Badge>
                <span>{t("hosts.tunnelEnabledDescription")}</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
            {ready && tunnel && (
              <Sheet
                open={form === "tunnel" && !received}
                onOpenChange={(open) => openForm("tunnel", open)}
              >
                <SheetTrigger
                  render={
                    <Button
                      variant={tunnel.configured ? "outline" : "default"}
                      disabled={tunnelSetup.isPending || pending || operations.isLoading}
                    />
                  }
                >
                  <Cable data-icon="inline-start" />
                  {tunnel.configured
                    ? t("hosts.reconfigureTunnel")
                    : t("hosts.configureTunnel")}
                </SheetTrigger>
                <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
                  <SheetHeader>
                    <SheetTitle>{t("hosts.configureTunnelForHostid", { hostId })}</SheetTitle>
                    <SheetDescription>{t("hosts.tunnelDescription")}</SheetDescription>
                  </SheetHeader>
                  <form
                    className="px-4 pb-6"
                    onSubmit={(event) => {
                      event.preventDefault();
                      tunnelSetup.mutate(new FormData(event.currentTarget));
                    }}
                  >
                    <FieldGroup>
                      <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
                        <p className="font-medium text-foreground">{t("hosts.tunnelActionsHeading")}</p>
                        <ol className="list-decimal space-y-1.5 pl-4 text-muted-foreground">
                          <li>
                            <Trans
                              i18nKey="hosts.tunnelActionCloudflare"
                              values={{
                                tunnelName: tunnel.tunnelName,
                                serviceName: tunnel.serviceName,
                              }}
                              components={{ code: <code className="wrap-anywhere text-foreground" /> }}
                            />
                          </li>
                          <li>
                            <Trans
                              i18nKey="hosts.tunnelActionWorker"
                              values={{
                                bindingName: tunnel.bindingName,
                                tokenSecretName: tunnel.tokenSecretName,
                                workerName: tunnel.workerName,
                              }}
                              components={{ code: <code className="wrap-anywhere text-foreground" /> }}
                            />
                          </li>
                          <li>
                            <Trans
                              i18nKey="hosts.tunnelActionHost"
                              values={{ hostId }}
                              components={{ code: <code className="wrap-anywhere text-foreground" /> }}
                            />
                          </li>
                        </ol>
                        <p className="border-t pt-2 text-xs text-muted-foreground">
                          {t("hosts.tunnelResourceFootprint")}
                        </p>
                      </div>
                      <Field>
                        <FieldLabel htmlFor="tunnel-account-id">
                          {t("hosts.cloudflareAccountId")}
                        </FieldLabel>
                        <Input
                          id="tunnel-account-id"
                          name="accountId"
                          required
                          pattern="[0-9a-fA-F]{32}"
                          defaultValue={tunnel.accountId ?? ""}
                          placeholder="0123456789abcdef0123456789abcdef"
                          className="font-mono"
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="tunnel-api-token">
                          {t("hosts.cloudflareApiToken")}
                        </FieldLabel>
                        <Input
                          id="tunnel-api-token"
                          name="apiToken"
                          type="password"
                          required
                          autoComplete="off"
                          aria-describedby="tunnel-api-token-help"
                          className="font-mono"
                        />
                        <FieldDescription id="tunnel-api-token-help">
                          {t("hosts.cloudflareApiTokenHelp")}{" "}
                          <a
                            href="https://dash.cloudflare.com/profile/api-tokens"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 underline underline-offset-4 hover:text-foreground"
                          >
                            {t("hosts.createCloudflareToken")}
                            <ArrowUpRight aria-hidden="true" className="size-3" />
                          </a>
                        </FieldDescription>
                      </Field>
                      <details className="text-sm text-muted-foreground">
                        <summary className="cursor-pointer">{t("hosts.tunnelAdvanced")}</summary>
                        <div className="mt-3">
                          <Field>
                            <FieldLabel htmlFor="tunnel-worker-name">
                              {t("hosts.cloudflareWorkerName")}
                            </FieldLabel>
                            <Input
                              id="tunnel-worker-name"
                              name="workerName"
                              defaultValue={tunnel.workerName}
                              pattern="[a-z0-9][a-z0-9-]{0,62}"
                              className="font-mono"
                            />
                            <FieldDescription>{t("hosts.cloudflareWorkerNameHelp")}</FieldDescription>
                          </Field>
                        </div>
                      </details>
                      <Issue error={tunnelSetup.error || (waiting && operations.error)} />
                      {submission}
                      <Button type="submit" disabled={busy}>
                        {t("hosts.authorizeAndConfigureTunnel")}
                      </Button>
                    </FieldGroup>
                  </form>
                </SheetContent>
              </Sheet>
            )}
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" />}>
                <ServerOff data-icon="inline-start" />
                {t("hosts.retireServer")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("hosts.retireHostid", { hostId })}</AlertDialogTitle>
                  <AlertDialogDescription>{t("hosts.retireDescription")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("activity.cancel")}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => propose.mutate("retiring")}>
                    {t("hosts.createRetirementChange")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            </div>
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
                {t("hosts.removeCredentials")}
              </Button>
            ) : (
              <AlertDialog>
                <AlertDialogTrigger
                  render={<Button variant="destructive" disabled={action.isPending || pending} />}
                >
                  {t("hosts.stopServicesAndRevokeKey")}
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {t("hosts.stopServicesOnHostidNow", { hostId })}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      {t(
                        Object.keys(host.services).length
                          ? "hosts.stopNamedServices"
                          : "hosts.stopAllServices",
                        {
                          services: new Intl.ListFormat(i18n.language).format(
                            Object.keys(host.services),
                          ),
                        },
                      )}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("activity.cancel")}</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={() => action.mutate({ path: "retire", body: {} })}
                    >
                      {t("hosts.confirmStopAndRevoke")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {newestRetired?.conclusion !== "success" &&
              current?.title === "retire · " + hostId &&
              !pending && (
                <AlertDialog>
                  <AlertDialogTrigger render={<Button variant="outline" />}>
                    {t("hosts.removeUnreachableHost")}
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        {t("hosts.removeHostidFromInventory", { hostId })}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {t("hosts.unreachableDescription")}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <Field>
                      <FieldLabel htmlFor="confirm-retire">
                        {t("hosts.enterTheHostIdHostid", { hostId })}
                      </FieldLabel>
                      <Input
                        id="confirm-retire"
                        value={retirementConfirmation}
                        onChange={(event) => setRetirementConfirmation(event.target.value)}
                      />
                    </Field>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{t("activity.cancel")}</AlertDialogCancel>
                      <AlertDialogAction
                        disabled={retirementConfirmation !== hostId || action.isPending}
                        onClick={() =>
                          action.mutate({
                            path: "remove-unreachable",
                            body: { run: current.id, confirmation: retirementConfirmation },
                          })
                        }
                      >
                        {t("hosts.removeSettings")}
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
  const { t } = useTranslation();
  return (
    <div className="mt-2 grid gap-1.5">
      <span>{t("hosts.debianInstall")}</span>
      <code className="rounded bg-muted px-2 py-1.5 text-sm/6 wrap-anywhere">
        sudo apt-get update &amp;&amp; sudo apt-get install -y age
      </code>
      <span>
        <Trans i18nKey="hosts.verifyAge" components={{ command: <code /> }} />
      </span>
    </div>
  );
}

function HostFingerprintField({ id }: { id: string }) {
  const { t } = useTranslation();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{t("hosts.sshHostFingerprint")}</FieldLabel>
      <Input
        id={id}
        name="fingerprint"
        placeholder="SHA256:…"
        aria-describedby={id + "-help"}
        spellCheck={false}
        required
      />
      <FieldDescription id={id + "-help"} className="flex flex-col gap-2">
        <span>{t("hosts.fingerprintHelp")}</span>
        <code className="wrap-anywhere">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>
      </FieldDescription>
    </Field>
  );
}
