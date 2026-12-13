import { MessageError } from "@/i18n/message-error";
import { useTranslation } from "react-i18next";
import { EditMark, editState } from "./EditMark";
import { lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createTwoFilesPatch } from "diff";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Plus, Server, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { hostEnrollment } from "../shared/host-enrollment";
import { Button } from "@/components/ui/button";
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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldSeparator,
  FieldSet,
  FieldLegend,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { DraftBaseline, DraftScope, clearFormDrafts, useFormDraft, useFormDraftConflict, useHasFormDraft } from "./lib/form-draft";
import { navigate, useLocationParams } from "./lib/navigation";
import { api, ApiError, projectId } from "@/lib/api";
import type { Snapshot } from "@/lib/api";
import { FieldHelp, ServiceSettingsHelp, type SettingsSection } from "./ServiceSettingsHelp";
import { AddServiceVariables, InitialEnvironmentFields } from "./InitialEnvironment";
import { readInitialEnvironment, serviceEnvFiles } from "./lib/initial-environment";
import { ResolveLatestImage } from "./ResolveLatestImage";
import { ServiceEnvironment } from "./ServiceEnvironment";
import { AddHost, HostOperations } from "./Servers";
import {
  cue,
  imageProxyPattern,
  options,
  suggestedDeploymentTag,
  validImage,
  validPort,
} from "@/lib/cue";
import type { Host, Service } from "@/lib/cue";
import type { CueRange } from "@/lib/cue-client";
import { EnumField, Issue, ListFieldHeader, NetworkField, SectionActions } from "./Controls";
import {
  RemoveService,
  ResourceSettings,
  StartupSettings,
  MountForm,
  SiteSettings,
} from "./AdvancedForms";
import type { Edit } from "./AdvancedForms";

const CueSourceForm = lazy(() => import("./CueSourceForm"));

export function Workspace({
  snapshot,
  hosts,
  onChange,
  onDeploy,
  deploying,
}: {
  snapshot: Snapshot;
  hosts: Record<string, Host>;
  onChange: (pull: number) => void;
  onDeploy: (host: string) => void;
  deploying: boolean;
}) {
  const { t } = useTranslation();
  const selectedHost = useLocationParams().get("host") ?? "";
  const selectHost = (host: string) =>
    navigate({ host, service: undefined, tab: undefined, section: undefined });
  const hostId = Object.hasOwn(hosts, selectedHost) ? selectedHost : Object.keys(hosts)[0];
  const host = hosts[hostId];
  if (!host)
    return (
      <div className="flex flex-col gap-4">
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight">{t("app.servers")}</h1>
        <Empty className="border bg-card">
          <EmptyHeader><EmptyTitle>{t("workspace.noServersRegistered")}</EmptyTitle></EmptyHeader>
          <EmptyContent><AddHost snapshot={snapshot} onChange={onChange} /></EmptyContent>
        </Empty>
      </div>
    );
  const path = "config/" + hostId + ".cue";
  const source = snapshot.files[path];
  const enrollment = hostEnrollment(source) ?? "legacy";
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight wrap-anywhere">
          {t("app.servers")}
        </h1>
        <div className="flex flex-wrap gap-2">
          <AddHost snapshot={snapshot} onChange={onChange} />
          <Button
            variant="outline"
            onClick={() => onDeploy(hostId)}
            disabled={deploying || host.metadata.lifecycle !== "active"}
          >
            <Terminal data-icon="inline-start" />
            {t("workspace.redeployThisHost")}
          </Button>
        </div>
      </div>
      <RadioGroup
        aria-label={t("workspace.selectServer")}
        className="gap-3 sm:grid-cols-3"
        value={hostId}
        onValueChange={(id: string) => selectHost(id)}
      >
        {Object.entries(hosts).map(([id, item]) => (
          <FieldLabel
            key={id}
            className="min-w-0 cursor-pointer bg-card has-data-checked:ring-2 has-data-checked:ring-primary"
          >
            <Field orientation="horizontal" className="h-full">
              <FieldContent className="min-w-0 gap-1.5">
                <FieldTitle id={`server-name-${id}`} className="w-auto wrap-break-word">
                  <Server aria-hidden="true" className="size-4 shrink-0" />
                  {item.metadata.name}
                </FieldTitle>
                <FieldDescription className="flex flex-wrap gap-x-3">
                  <span className="font-mono">{id}</span>
                  <span>{t("workspace.serviceCount", { count: Object.keys(item.services).length })}</span>
                </FieldDescription>
                {["pending", "retiring"].includes(item.metadata.lifecycle) && (
                  <Badge variant="secondary">
                    {item.metadata.lifecycle === "pending"
                      ? t("workspace.awaitingInitialization")
                      : t("workspace.retiring")}
                  </Badge>
                )}
              </FieldContent>
              <RadioGroupItem value={id} aria-labelledby={`server-name-${id}`} />
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      {source && (
        <DraftBaseline.Provider value={source}>
          <DraftScope.Provider value={"host-draft:" + projectId + ":" + hostId + "/" + enrollment}>
            <HostEditor
              key={hostId + "/" + enrollment}
              redeploy={
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  disabled={deploying}
                  onClick={() => onDeploy(hostId)}
                >
                  {t("workspace.redeployThisHost")}
                </Button>
              }
              path={path}
              hostId={hostId}
              host={host}
              snapshot={snapshot}
              onChange={onChange}
            />
          </DraftScope.Provider>
        </DraftBaseline.Provider>
      )}
    </div>
  );
}

type ChangeDraft = { title: string; source: string; base: string };
function readDraft(key: string): ChangeDraft | undefined {
  const raw = sessionStorage.getItem(key);
  if (!raw) return;
  try {
    const value = JSON.parse(raw);
    if (
      typeof value?.source === "string" &&
      typeof value.base === "string" &&
      typeof value.title === "string"
    )
      return value;
  } catch {
    /* Ignore an unreadable browser draft. */
  }
}

function HostEditor({
  redeploy,
  path,
  hostId,
  host: committedHost,
  snapshot,
  onChange,
}: {
  redeploy: ReactNode;
  path: string;
  hostId: string;
  host: Host;
  snapshot: Snapshot;
  onChange: (n: number) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const params = useLocationParams();
  const requestedTab = params.get("tab") ?? "services";
  const tab = ["services", "sites", "settings", "source"].includes(requestedTab)
    ? requestedTab
    : "services";
  const setTab = (tab: string) => navigate({ tab });
  const focusOperations = useRef(false);
  const supportsInitialEnv =
    /\binitialEnv\?\s*:/.test(snapshot.files["homelab-schema.cue"] ?? "") &&
    committedHost.metadata.credentials === "managed";
  const supportsImageDelivery = /\bimageDelivery\s*:/.test(
    snapshot.files["homelab-schema.cue"] ?? snapshot.files["config/schema.cue"] ?? "",
  );
  const supportsImageProxy = /\bimageProxy\?\s*:/.test(
    snapshot.files["homelab-schema.cue"] ?? "",
  );
  const original = snapshot.files[path];
  const enrollment = hostEnrollment(original);
  const key = "host-draft:" + projectId + ":" + hostId + (enrollment ? ":" + enrollment : "");
  const scope = useContext(DraftScope);
  const [draft, setDraft] = useState(() => readDraft(key));
  const formConflict = useFormDraftConflict();
  const stale = draft && draft.base !== original;
  const effective = draft && !stale ? draft.source : original;
  const parsed = useQuery({
    queryKey: ["draft-host", scope, snapshot.revision, effective],
    enabled: effective !== original,
    queryFn: async () =>
      (
        await cue<Record<string, Host>>({
          action: "inspect",
          files: { ...snapshot.files, [path]: effective },
        })
      )[hostId],
    staleTime: Infinity,
  });
  const host = parsed.data ?? committedHost;
  const [sourceEdit, setSourceEdit] = useFormDraft<{ base: string; text: string } | undefined>(
    "source/input",
    undefined,
  );
  const source = sourceEdit?.text ?? effective;
  const setSource = (text: string) =>
    setSourceEdit(text === effective ? undefined : { base: sourceEdit?.base ?? effective, text });
  const [restartInput, setRestart] = useFormDraft<string | undefined>(
    "settings/restart",
    undefined,
  );
  const restart = restartInput ?? host.restart;
  const committedDelivery = committedHost.metadata.imageDelivery ?? "ssh";
  const stagedDelivery = host.metadata.imageDelivery ?? "ssh";
  const [imageDeliveryInput, setImageDelivery] = useFormDraft<string | undefined>(
    "settings/imageDelivery",
    undefined,
  );
  const imageDelivery = imageDeliveryInput ?? stagedDelivery;
  const committedProxy = committedHost.metadata.imageProxy ?? "";
  const stagedProxy = host.metadata.imageProxy ?? "";
  const [imageProxyInput, setImageProxy] = useFormDraft<string | undefined>(
    "settings/imageProxy",
    undefined,
  );
  const imageProxy = imageProxyInput ?? stagedProxy;
  const trimmedProxy = imageProxy.trim();
  const effectiveProxy = imageDelivery === "direct" ? trimmedProxy : "";
  const proxyInvalid =
    supportsImageProxy &&
    imageDelivery === "direct" &&
    trimmedProxy !== "" &&
    !imageProxyPattern.test(trimmedProxy);
  const restartChanged = restart !== host.restart;
  const deliveryChanged = supportsImageDelivery && imageDelivery !== stagedDelivery;
  const proxyChanged = supportsImageProxy && effectiveProxy !== stagedProxy;
  const hostSettingsChanged = restartChanged || deliveryChanged || proxyChanged;
  const imageDeliveryLabels: Record<string, string> = {
    ssh: t("workspace.imageDeliverySsh"),
    direct: t("workspace.imageDeliveryDirect"),
  };
  const selectedService = params.get("service") ?? "";
  const selectService = (service: string) => navigate({ service });
  const services = Object.keys(host.services);
  const serviceId = services.includes(selectedService) ? selectedService : services[0];
  const [previewOpen, setPreviewOpen] = useState(false);
  const view = [tab, serviceId, params.get("section")].join("/");
  const [issue, setIssue] = useState<{ view: string; error: unknown }>();
  const error = issue?.view === view ? issue.error : undefined;
  const setError = (error: unknown) => setIssue({ view, error });
  const [notice, setNotice] = useState("");
  const staging = useRef(false);
  const [isStaging, setIsStaging] = useState(false);
  function discard() {
    sessionStorage.removeItem(key);
    setDraft(undefined);
    setPreviewOpen(false);
    setNotice("");
  }
  const submit = useMutation({
    mutationFn: (change: ChangeDraft) =>
      api<{ number: number }>("changes", {
        revision: snapshot.revision,
        host: hostId,
        title: change.title,
        source: change.source,
      }),
    onSuccess: ({ number }) => {
      sessionStorage.removeItem(key);
      setDraft(undefined);
      onChange(number);
    },
  });

  const pendingPull = submit.error instanceof ApiError && submit.error.key === "errors.pendingHostChange"
    ? Number(submit.error.values?.number) : undefined;

  const stagedVariables = Object.keys(host.services[serviceId]?.initialEnv ?? {}).filter(
    (key) => !Object.hasOwn(committedHost.services[serviceId]?.initialEnv ?? {}, key),
  );

  async function stage(updated: string, restoring = false) {
    if (stale) throw new MessageError("workspace.staleDraft");
    if (formConflict) throw new MessageError("workspace.formBaselineChanged");
    if (updated === effective) throw new MessageError("workspace.theConfigurationHasNoChanges");
    const inspected = await cue<Record<string, Host>>({
      action: "inspect",
      files: { ...snapshot.files, [path]: updated },
    });
    client.setQueryData(["draft-host", scope, snapshot.revision, updated], inspected[hostId]);
    const change = {
      source: updated,
      base: original,
      title: "config(" + hostId + "): update host configuration",
    };
    if (updated === original) {
      sessionStorage.removeItem(key);
      setDraft(undefined);
      setNotice("workspace.restoredDraft");
    } else {
      sessionStorage.setItem(key, JSON.stringify(change));
      setDraft(change);
      setNotice(restoring ? "workspace.tabRestored" : "workspace.stagedInTheDraftForHostid");
    }
    if (sourceEdit?.base === effective && sourceEdit.text === effective) setSourceEdit(undefined);
    submit.reset();
  }
  async function previewEdit(...[, fieldPath, values, remove, next]: Parameters<Edit>) {
    if (staging.current) throw new MessageError("workspace.stagingBusy");
    if (sourceEdit && sourceEdit.text !== effective)
      throw new MessageError("workspace.sourceUnstaged");
    staging.current = true;
    setIsStaging(true);
    try {
      setError(undefined);
      let updated = effective;
      for (const patch of [{ path: fieldPath, values, remove }, ...(next ? [next] : [])]) {
        updated = await cue<string>({
          action: "edit",
          source: updated,
          path: ["hosts", hostId, ...patch.path],
          values: patch.values,
          remove: patch.remove,
        });
      }
      await stage(updated);
    } finally {
      staging.current = false;
      setIsStaging(false);
    }
  }

  const edit: Edit = async (...args) => {
    try {
      await previewEdit(...args);
      return true;
    } catch (caught) {
      setError(caught);
      return false;
    }
  };

  async function restoreSource(updated: string) {
    if (staging.current) return false;
    staging.current = true;
    setIsStaging(true);
    try {
      if (sourceEdit && sourceEdit.text !== effective)
        throw new MessageError("workspace.sourceUnstaged");
      await stage(updated, true);
      setError(undefined);
      return true;
    } catch (caught) {
      setError(caught);
      return false;
    } finally {
      staging.current = false;
      setIsStaging(false);
    }
  }

  async function previewSource(event: FormEvent, service?: { path: string[]; text: string }) {
    event.preventDefault();
    if (staging.current) return;
    staging.current = true;
    setIsStaging(true);
    setError(undefined);
    try {
      if (sourceEdit && sourceEdit.base !== effective)
        throw new MessageError("workspace.sourceBaselineChanged");
      const updated = await cue<string>(service
        ? { action: "format-service", source: service.text, original: effective, path: service.path }
        : { action: "format", source });
      await stage(updated);
      setSourceEdit(undefined);
    } catch (caught) {
      setError(caught);
    } finally {
      staging.current = false;
      setIsStaging(false);
    }
  }

  return (
    <section aria-label={host.metadata.name} className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{host.metadata.name}</h2>
        {draft && (
          <Button disabled={isStaging} onClick={() => setPreviewOpen(true)}>
            {t("workspace.reviewHostDraft")}
          </Button>
        )}
      </div>
      {stale && <Alert variant="destructive"><AlertDescription>{t("workspace.staleDraftHelp")}</AlertDescription></Alert>}
      {formConflict && (
        <Alert variant="destructive">
          <AlertTitle>{t("workspace.hostChanged")}</AlertTitle>
          <AlertDescription className="gap-2">
            <p>{t("workspace.unstagedConflict")}</p>
            <Button variant="outline" size="sm" className="w-fit" onClick={() => {
              clearFormDrafts(scope);
              setError(undefined);
            }}>
              {t("workspace.discardUnstaged")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <Issue error={parsed.error} />
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(notice, { hostId })}
        </p>
      )}
      {effective !== original && parsed.isPending ? (
        <p role="status">{t("workspace.restoringHostDraft")}</p>
      ) : (
        <Tabs
          value={tab}
          onValueChange={(value) => {
            setError(undefined);
            setTab(value);
          }}
        >
          <TabsList aria-label={t("workspace.serverConfiguration")} className="h-auto flex-wrap">
            <TabsTrigger value="services">{t("workspace.services")}</TabsTrigger>
            <TabsTrigger value="sites">{t("forms.sites")}</TabsTrigger>
            <TabsTrigger value="settings">{t("workspace.hostSettings")}</TabsTrigger>
            <TabsTrigger value="source">CUE</TabsTrigger>
          </TabsList>
          <TabsContent value="services" className="pt-2">
            <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(220px,0.8fr)_minmax(0,2fr)]">
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle>{t("workspace.services")}</CardTitle>
                  <CardAction>
                    <NewService
                      hostId={hostId}
                      available={supportsInitialEnv}
                      host={host}
                      edit={(id, value) =>
                        previewEdit("add service " + id, ["services"], { [id]: value })
                      }
                    />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 px-2">
                  {services.length === 0 ? (
                    <Empty><EmptyHeader><EmptyTitle>{t("workspace.noServices")}</EmptyTitle></EmptyHeader></Empty>
                  ) : (
                    <>
                      <div className="px-2 xl:hidden">
                        <Select
                          value={serviceId}
                          onValueChange={(id) => {
                            if (id) {
                              setError(undefined);
                              selectService(id);
                            }
                          }}
                        >
                          <SelectTrigger
                            aria-label={t("workspace.selectService")}
                            className="w-full"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {services.map((id) => (
                                <SelectItem key={id} value={id}>{id}</SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="hidden xl:block">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>{t("workspace.name")}</TableHead>
                              <TableHead>{t("workspace.network")}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {services.map((id) => (
                              <TableRow
                                key={id}
                                className="cursor-pointer"
                                data-state={id === serviceId ? "selected" : undefined}
                                onClick={() => {
                                  setError(undefined);
                                  selectService(id);
                                }}
                              >
                                <TableCell>
                                  <Button variant="ghost" size="sm" aria-pressed={id === serviceId}>
                                    {id}
                                  </Button>
                                </TableCell>
                                <TableCell className="text-muted-foreground">
                                  {host.services[id].compose.networks?.join(t("workspace.listSeparator")) ??
                                    host.services[id].compose.network_mode ??
                                    t("controls.default")}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
              {serviceId && (
                <DraftScope.Provider value={scope + "/services/" + serviceId}>
                  <ServiceEditor
                    key={serviceId}
                    original={committedHost.services[serviceId]}
                    baseSource={original}
                    draftSource={effective}
                    hostId={hostId}
                    busy={isStaging || Boolean(stale)}
                    restoreSource={restoreSource}
                    cuePanel={
                      <ServiceCuePanel
                        filename={path}
                        files={snapshot.files}
                        hostId={hostId}
                        serviceId={serviceId}
                        original={original}
                        effective={effective}
                        baseline={sourceEdit?.base ?? effective}
                        source={source}
                        busy={isStaging}
                        onChange={setSource}
                        onReset={() => {
                          setSourceEdit(undefined);
                          setError(undefined);
                        }}
                        onSubmit={previewSource}
                        openHostSource={() => {
                          setError(undefined);
                          setTab("source");
                        }}
                      />
                    }
                    environment={
                      <>
                        <ServiceEnvironment
                          key={snapshot.revision}
                          stagedVariables={stagedVariables}
                          stageValue={(key, payload) =>
                            previewEdit(
                              "edit initial value",
                              ["services", serviceId, "initialEnv"],
                              { [key]: payload },
                            )
                          }
                          hostId={hostId}
                          revision={snapshot.revision}
                          enrollment={enrollment}
                          host={committedHost}
                          serviceId={serviceId}
                          imageSource={host.services[serviceId].image.source}
                          configureHost={() => {
                            focusOperations.current = true;
                            setTab("settings");
                          }}
                          redeploy={redeploy}
                        />
                        <AddServiceVariables
                          key={serviceId}
                          host={host}
                          hostId={hostId}
                          serviceId={serviceId}
                          available={supportsInitialEnv}
                          stage={(initial) => {
                            const path = ["services", serviceId];
                            const service = host.services[serviceId];
                            const files = serviceEnvFiles(serviceId, service);
                            return previewEdit(
                              "add service variables",
                              [...path, "initialEnv"],
                              initial,
                              undefined,
                              files === service.compose.env_file
                                ? undefined
                                : { path: [...path, "compose"], values: { env_file: files } },
                            );
                          }}
                        />
                      </>
                    }
                    serviceId={serviceId}
                    host={host}
                    edit={edit}
                    clearError={() => setError(undefined)}
                  />
                </DraftScope.Provider>
              )}
            </div>
          </TabsContent>
          <TabsContent value="sites" className="pt-2">
            <SiteSettings committed={committedHost} host={host} edit={edit} />
          </TabsContent>
          <TabsContent value="settings" className="flex flex-col gap-4 pt-2">
            <Card>
              <CardHeader>
                <CardTitle>{t("workspace.hostSettings")}</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!hostSettingsChanged || proxyInvalid || isStaging || Boolean(stale)) return;
                    const patches: {
                      path: string[];
                      values?: Record<string, unknown>;
                      remove?: string[];
                    }[] = [];
                    if (restartChanged) patches.push({ path: [], values: { restart } });
                    if (deliveryChanged || proxyChanged) {
                      const values: Record<string, unknown> = {};
                      const remove: string[] = [];
                      if (deliveryChanged) values.imageDelivery = imageDelivery;
                      if (proxyChanged) {
                        if (effectiveProxy) values.imageProxy = effectiveProxy;
                        else remove.push("imageProxy");
                      }
                      patches.push({
                        path: ["metadata"],
                        values: Object.keys(values).length ? values : undefined,
                        remove: remove.length ? remove : undefined,
                      });
                    }
                    const [first, second] = patches;
                    void edit(
                      "update host settings",
                      first.path,
                      first.values,
                      first.remove,
                      second,
                    ).then((saved) => {
                      if (saved) {
                        if (restartChanged) setRestart(undefined);
                        if (deliveryChanged) setImageDelivery(undefined);
                        if (proxyChanged) setImageProxy(undefined);
                      }
                    });
                  }}
                >
                  <FieldGroup>
                    <EnumField
                      label={t("workspace.restartPolicy")}
                      state={editState(committedHost.restart, host.restart, restart)}
                      value={restart}
                      values={options.restart}
                      change={(next) => setRestart(next === host.restart ? undefined : next)}
                    />
                    <EnumField
                      label={t("workspace.imageDelivery")}
                      help={<FieldHelp field="imageDelivery" />}
                      disabled={!supportsImageDelivery}
                      description={
                        !supportsImageDelivery ? t("workspace.imageDeliveryUnavailable") : undefined
                      }
                      state={
                        supportsImageDelivery
                          ? editState(committedDelivery, stagedDelivery, imageDelivery)
                          : undefined
                      }
                      value={imageDelivery}
                      values={options.imageDelivery}
                      labels={imageDeliveryLabels}
                      change={(next) =>
                        setImageDelivery(next === stagedDelivery ? undefined : next)
                      }
                    />
                    {supportsImageProxy && imageDelivery === "direct" && (
                      <Field data-invalid={proxyInvalid || undefined}>
                        <div className="flex items-center gap-1">
                          <FieldLabel htmlFor="host-image-proxy">
                            {t("workspace.imageProxy")}
                          </FieldLabel>
                          <FieldHelp field="imageProxy" />
                          <EditMark
                            state={editState(committedProxy, stagedProxy, trimmedProxy)}
                          />
                        </div>
                        <Input
                          id="host-image-proxy"
                          value={imageProxy}
                          placeholder={t("workspace.imageProxyPlaceholder")}
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          aria-invalid={proxyInvalid || undefined}
                          onChange={(event) => {
                            const next = event.target.value;
                            setImageProxy(next === stagedProxy ? undefined : next);
                          }}
                        />
                        {proxyInvalid && (
                          <FieldError>{t("workspace.invalidImageProxy")}</FieldError>
                        )}
                      </Field>
                    )}
                    <div>
                      <Button
                        type="submit"
                        disabled={!hostSettingsChanged || proxyInvalid || isStaging || Boolean(stale)}
                      >
                        {t("controls.stageChanges")}
                      </Button>
                    </div>
                  </FieldGroup>
                </form>
              </CardContent>
            </Card>
            <section
              aria-label={t("hosts.operations")}
              tabIndex={-1}
              ref={(node) => {
                if (node && focusOperations.current) {
                  focusOperations.current = false;
                  node.focus();
                  node.scrollIntoView({ block: "start" });
                }
              }}
            >
              <HostOperations
                hostId={hostId}
                host={committedHost}
                snapshot={snapshot}
                onChange={onChange}
              />
            </section>
          </TabsContent>
          <TabsContent value="source" className="pt-2">
            <Card>
              <CardHeader>
                <CardTitle>{t("workspace.cueSource")}</CardTitle>
                <CardDescription className="font-mono">{path}</CardDescription>
              </CardHeader>
              <CardContent>
                <Suspense fallback={<Skeleton className="h-60" />}>
                  <CueSourceForm
                    filename={path}
                    files={snapshot.files}
                    label={t("workspace.hostConfiguration")}
                    value={source}
                    state={editState(original, effective, source)}
                    busy={isStaging}
                    onChange={setSource}
                    onSubmit={previewSource}
                    onReset={source !== effective ? () => {
                      setSourceEdit(undefined);
                      setError(undefined);
                    } : undefined}
                  />
                </Suspense>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
      <Issue error={error} />
      <Dialog
        open={previewOpen}
        onOpenChange={(open, event) => {
          if (!open && submit.isPending) {
            event.cancel();
            return;
          }
          setPreviewOpen(open);
        }}
      >
        {draft && (
          <DialogContent
            showCloseButton={!submit.isPending}
            className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-4xl"
          >
            <DialogHeader className="pr-8">
              <DialogTitle>{t("workspace.draftForHostid", { hostId })}</DialogTitle>
              {committedHost.metadata.lifecycle === "active" && (
                <DialogDescription>{t("workspace.deployAfterMerge")}</DialogDescription>
              )}
            </DialogHeader>
            <div className="flex min-h-0 flex-col gap-3">
              <Issue error={submit.error} />
              {pendingPull && (
                <Button size="sm" variant="outline" className="self-start" onClick={() => onChange(pendingPull)}>
                  {t("activity.viewChangeConsolepull", { consolePull: pendingPull })}
                </Button>
              )}
              <pre
                role="region"
                aria-label={t("workspace.configurationDiff")}
                tabIndex={0}
                className="min-h-0 overflow-auto overscroll-contain rounded-lg bg-muted p-3 text-sm/6"
              >
                {createTwoFilesPatch(path, path, draft.base, draft.source)}
              </pre>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={submit.isPending}
                onClick={() => {
                  if (window.confirm(t("workspace.discardConfirmation"))) discard();
                }}
              >
                {t("workspace.discardDraft")}
              </Button>
              <Button
                onClick={() => submit.mutate(draft)}
                disabled={submit.isPending || Boolean(stale) || parsed.isError || parsed.isPending}
              >
                {submit.isPending ? t("migration.creating") : t("workspace.createChangeRequest")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}

function ServiceCuePanel({
  filename, files, hostId, serviceId, original, effective, baseline, source, busy,
  onChange, onReset, onSubmit, openHostSource,
}: {
  filename: string;
  files: Snapshot["files"];
  hostId: string;
  serviceId: string;
  original: string;
  effective: string;
  baseline: string;
  source: string;
  busy: boolean;
  onChange: (text: string) => void;
  onReset: () => void;
  onSubmit: (event: FormEvent, service: { path: string[]; text: string }) => Promise<void>;
  openHostSource: () => void;
}) {
  const { t } = useTranslation();
  const path = ["hosts", hostId, "services", serviceId];
  const rangeQuery = useQuery({
    queryKey: ["service-source", hostId, serviceId, original, baseline],
    queryFn: async () => {
      const locate = (source: string) => cue<CueRange | null>({ action: "service-range", source, path });
      const range = await locate(baseline);
      const originalRange = baseline === original ? range : await locate(original);
      return { range, originalRange };
    },
    retry: false,
    staleTime: Infinity,
  });
  if (rangeQuery.isPending) return <Skeleton className="h-60" />;
  const range = rangeQuery.data?.range;
  const prefix = range ? baseline.slice(0, range.from) : "";
  const suffix = range ? baseline.slice(range.to) : "";
  const inScope = source.length >= prefix.length + suffix.length &&
    source.startsWith(prefix) && source.endsWith(suffix);
  if (!range || !inScope) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Issue error={rangeQuery.error} />
        <p className="text-muted-foreground">
          {t(inScope ? "cue.serviceDeclarationUnavailable" : "cue.hostInputPending")}
        </p>
        <Button variant="outline" onClick={openHostSource}>{t("cue.openHostSource")}</Button>
      </div>
    );
  }
  const text = source.slice(prefix.length, source.length - suffix.length);
  const before = rangeQuery.data?.originalRange;
  const staged = baseline.slice(range.from, range.to);
  return (
    <Suspense fallback={<Skeleton className="h-60" />}>
      <CueSourceForm
        filename={filename}
        files={files}
        prefix={prefix}
        suffix={suffix}
        label={t("cue.serviceSource", { service: serviceId })}
        value={text}
        state={editState(before ? original.slice(before.from, before.to) : undefined, staged, text)}
        busy={busy}
        onChange={(value) => onChange(prefix + value + suffix)}
        onSubmit={(event) => onSubmit(event, { path, text })}
        onReset={source !== effective ? onReset : undefined}
      />
    </Suspense>
  );
}

function readImage(values: FormData): Service["image"] {
  return {
    source: String(values.get("source") ?? "").trim(),
    target: String(values.get("target") ?? "").trim(),
  };
}

const sectionFields: Record<SettingsSection, string[][]> = {
  image: [["image"]],
  network: [["ports"], ["compose", "networks"], ["compose", "network_mode"]],
  environment: [["initialEnv"], ["env"], ["compose", "environment"], ["compose", "env_file"]],
  startup: [
    ["compose", "depends_on"],
    ["compose", "healthcheck"],
  ],
  resources: ["mem_limit", "pids_limit", "logging", "read_only", "cap_add"].map((key) => [
    "compose",
    key,
  ]),
  mounts: [["mounts"]],
};

function ServiceEditor({
  baseSource,
  draftSource,
  hostId,
  busy,
  restoreSource,
  cuePanel,
  original,
  serviceId,
  host,
  environment,
  clearError,
  edit,
}: {
  baseSource: string;
  draftSource: string;
  hostId: string;
  busy: boolean;
  restoreSource: (updated: string) => Promise<boolean>;
  cuePanel: ReactNode;
  original?: Service;
  environment: ReactNode;
  clearError: () => void;
  serviceId: string;
  host: Host;
  edit: Edit;
}) {
  const { t } = useTranslation();
  const service = host.services[serviceId];
  const sectionParam = useLocationParams().get("section");
  const section = (
    ["image", "network", "startup", "environment", "resources", "mounts", "source"].includes(
      sectionParam ?? "",
    )
      ? sectionParam
      : "image"
  ) as SettingsSection | "source";
  const tabList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = tabList.current;
    const active = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !active) return;
    const viewport = list.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < viewport.left) list.scrollLeft += tab.left - viewport.left;
    else if (tab.right > viewport.right) list.scrollLeft += tab.right - viewport.right;
  }, [section, t]);

  const setSection = (section: string) => {
    clearError();
    navigate({ section });
  };
  const [visitedEnvironment, setVisitedEnvironment] = useState(section === "environment");
  const scope = useContext(DraftScope);
  const hasInput = useHasFormDraft(section);
  const restorePaths = section === "source" ? [] : sectionFields[section];
  const compareFile = restorePaths.length > 0 && Boolean(original) && baseSource !== draftSource;
  const restored = useQuery({
    queryKey: ["restore-service-section", scope, section, baseSource, draftSource],
    enabled: compareFile,
    staleTime: Infinity,
    retry: false,
    queryFn: () =>
      cue<string>({
        action: "restore",
        original: baseSource,
        source: draftSource,
        paths: restorePaths.map((path) => [
          "hosts",
          hostId,
          "services",
          serviceId,
          ...path,
        ]),
      }),
  });
  const hasStaged = compareFile && restored.data !== undefined && restored.data !== draftSource;
  const [imageErrors, setImageErrors] = useState<{ source?: string; target?: string }>({});
  const [portError, setPortError] = useState("");
  async function restoreSection() {
    if (hasStaged && restored.data !== undefined && !(await restoreSource(restored.data))) return;
    clearFormDrafts(scope + "/" + section);
    if (section === "image") setImageErrors({});
    if (section === "network") setPortError("");
    clearError();
  }
  const revert = (
    <Button
      type="button"
      variant="ghost"
      onClick={restoreSection}
      disabled={busy || (compareFile && !restored.isSuccess) || (!hasStaged && !hasInput)}
      title={section === "environment" ? t("workspace.restoreDeclarationsHelp") : undefined}
    >
      {!original
        ? t("workspace.revertInput")
        : section === "environment"
          ? t("workspace.restoreDeclarations")
          : t("workspace.restoreConfiguration")}
    </Button>
  );
  function scopedEdit(form: string): Edit {
    return async (...args) => {
      const saved = await edit(...args);
      if (saved) clearFormDrafts(scope + "/" + form);
      return saved;
    };
  }
  const formProps = { serviceId, service, host, original, revert, busy };
  const [source, setSource] = useFormDraft("image/source", service.image.source);
  const [customTarget, setCustomTarget] = useFormDraft<string | undefined>(
    "image/target",
    undefined,
  );
  const latest = source.trim().endsWith(":latest");
  const defaultTarget =
    source.trim() === service.image.source ? service.image.target : suggestedDeploymentTag(source);
  const target = customTarget ?? defaultTarget;
  const [ports, setPorts] = useFormDraft("network/ports", service.ports);
  const [mode, setMode] = useFormDraft("network/mode", service.compose.network_mode ?? "");
  const [networks, setNetworks] = useFormDraft("network/networks", service.compose.networks ?? []);

  const imageDirty =
    source.trim() !== service.image.source || target.trim() !== service.image.target;

  function updateImage(field: keyof Service["image"], value: string) {
    if (field === "source") {
      setSource(value);
      setImageErrors((current) => ({
        target: customTarget === undefined ? undefined : current.target,
      }));
    } else {
      setCustomTarget(value === defaultTarget ? undefined : value);
      setImageErrors((current) => ({ source: current.source }));
    }
  }

  function reviewImage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!imageDirty || busy || latest) return;
    const updated = readImage(new FormData(event.currentTarget));
    if (!validImage(updated)) {
      const invalidFields = validImage.errors?.map((error) => error.instancePath);
      setImageErrors({
        source: invalidFields?.includes("/source") ? "workspace.invalidImageSource" : undefined,
        target: invalidFields?.includes("/target") ? "workspace.invalidImageTag" : undefined,
      });
      return;
    }
    if (updated.source !== service.image.source && updated.target === service.image.target) {
      setImageErrors({ target: "workspace.changeImageTag" });
      return;
    }
    setImageErrors({});
    void scopedEdit("image")(
      "update image for " + serviceId,
      ["services", serviceId, "image"],
      updated,
    );
  }

  const networkDirty =
    mode !== (service.compose.network_mode ?? "") ||
    JSON.stringify(mode ? [] : networks) !== JSON.stringify(service.compose.networks ?? []) ||
    JSON.stringify(ports ?? []) !== JSON.stringify(service.ports ?? []);

  function reviewNetwork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!networkDirty || busy) return;
    setPortError("");
    if (ports?.some((port) => !validPort(port))) {
      setPortError("workspace.checkThePortRangesAndProtocol");
      return;
    }
    const path = ["services", serviceId];
    const composeValues: Record<string, unknown> = {};
    const composeRemove: string[] = [];
    for (const [key, value] of Object.entries({
      network_mode: mode || undefined,
      networks: !mode && networks.length ? networks : undefined,
    })) {
      if (
        JSON.stringify(value) ===
        JSON.stringify(service.compose[key as "network_mode" | "networks"])
      )
        continue;
      if (value === undefined) composeRemove.push(key);
      else composeValues[key] = value;
    }
    const portsChanged = JSON.stringify(ports ?? []) !== JSON.stringify(service.ports ?? []);
    const values = portsChanged && ports?.length ? { ports } : undefined;
    const remove = portsChanged && !ports?.length ? ["ports"] : undefined;
    const composeChanged = Object.keys(composeValues).length > 0 || composeRemove.length > 0;
    void scopedEdit("network")(
      "update network and ports",
      path,
      values,
      remove,
      composeChanged
        ? { path: [...path, "compose"], values: composeValues, remove: composeRemove }
        : undefined,
    );
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Box aria-hidden="true" className="size-4" />
          {serviceId}
        </CardTitle>
        <CardAction className="flex items-center gap-1">
          {section !== "source" && <ServiceSettingsHelp section={section} />}
          <RemoveService serviceId={serviceId} edit={edit} />
        </CardAction>
      </CardHeader>
      <CardContent className="@container flex min-w-0 flex-col gap-4">
        <Issue error={compareFile && restored.error} />
        <Tabs
          className="gap-3"
          value={section}
          onValueChange={(value) => {
            setSection(value);
            if (value === "environment") setVisitedEnvironment(true);
          }}
        >
          <TabsList
            ref={tabList}
            aria-label={t("workspace.serviceConfiguration")}
            className="max-w-full justify-start overflow-x-auto group-data-horizontal/tabs:h-auto [&>button]:h-8 [&>button]:flex-none @md:[&>button]:h-7"
          >
            <TabsTrigger value="image">{t("help.image")}</TabsTrigger>
            <TabsTrigger value="network">{t("serviceTabs.network")}</TabsTrigger>
            <TabsTrigger value="environment">{t("serviceTabs.environment")}</TabsTrigger>
            <TabsTrigger value="startup">{t("serviceTabs.startup")}</TabsTrigger>
            <TabsTrigger value="resources">{t("serviceTabs.resources")}</TabsTrigger>
            <TabsTrigger value="mounts">{t("serviceTabs.mounts")}</TabsTrigger>
            <TabsTrigger value="source">CUE</TabsTrigger>
          </TabsList>
          <TabsContent value="source" className="min-w-0">
            {cuePanel}
          </TabsContent>
          <TabsContent value="image">
            <form onSubmit={reviewImage}>
              <FieldGroup>
                <Field data-invalid={Boolean(imageErrors.source)}>
                  <div className="flex items-center gap-1">
                    <FieldLabel htmlFor="image-source">{t("help.imageSource")}</FieldLabel>
                    <EditMark
                      state={editState(original?.image.source, service.image.source, source)}
                    />
                  </div>
                  <Input
                    id="image-source"
                    name="source"
                    spellCheck={false}
                    value={source}
                    onChange={(event) => updateImage("source", event.target.value)}
                    aria-invalid={Boolean(imageErrors.source)}
                    aria-describedby={latest || imageErrors.source ? "image-source-feedback" : undefined}
                    className="font-mono"
                  />
                  {latest && (
                    <ResolveLatestImage
                      id="image-source-feedback"
                      key={source.trim()}
                      source={source.trim()}
                      onResolved={(value) => updateImage("source", value)}
                    />
                  )}
                  {!latest && imageErrors.source && (
                    <FieldError id="image-source-feedback">{t(imageErrors.source)}</FieldError>
                  )}
                </Field>
                <Field data-invalid={Boolean(imageErrors.target)}>
                  <div className="flex items-center gap-1">
                    <FieldLabel htmlFor="image-target">{t("help.deploymentTag")}</FieldLabel>
                    <EditMark
                      state={editState(original?.image.target, service.image.target, target)}
                    />
                  </div>
                  <Input
                    id="image-target"
                    name="target"
                    spellCheck={false}
                    value={target}
                    onChange={(event) => updateImage("target", event.target.value)}
                    aria-invalid={Boolean(imageErrors.target)}
                    aria-describedby={imageErrors.target ? "image-target-feedback" : undefined}
                    className="font-mono"
                  />
                  {imageErrors.target && (
                    <FieldError id="image-target-feedback">{t(imageErrors.target)}</FieldError>
                  )}
                </Field>
                <SectionActions revert={revert} disabled={busy || !imageDirty || latest} />
              </FieldGroup>
            </form>
          </TabsContent>
          {service && (
            <TabsContent keepMounted value="network">
              <form onSubmit={reviewNetwork}>
                <FieldGroup>
                  <EnumField
                    label={t("help.networkMode")}
                    value={mode}
                    values={["", ...options.networkMode]}
                    change={setMode}
                    state={editState(
                      original?.compose.network_mode ?? "",
                      service.compose.network_mode ?? "",
                      mode,
                    )}
                  />
                  {!mode && (
                    <NetworkField
                      hostNetworks={host.networks}
                      value={networks}
                      change={setNetworks}
                      state={editState(
                        original?.compose.networks ?? [],
                        service.compose.networks ?? [],
                        networks,
                      )}
                    />
                  )}
                </FieldGroup>
                <FieldSeparator className="my-5" />
                {Object.entries(host.caddy.sites)
                  .filter(
                    ([, site]) => site.kind === "proxy" && site.upstream.service === serviceId,
                  )
                  .map(([domain]) => (
                    <Badge key={domain} variant="secondary">
                      {domain}
                    </Badge>
                  ))}

                <FieldGroup>
                  <ListFieldHeader
                    title={t("workspace.portMappings")}
                    state={editState(original?.ports ?? [], service.ports ?? [], ports ?? [])}
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setPorts([
                          ...(ports ?? []),
                          {
                            target: 0,
                            published: 0,
                            protocol: options.protocols[0],
                            exposure: options.exposure[0],
                          },
                        ])
                      }
                    >
                      <Plus data-icon="inline-start" />
                      {t("workspace.addPort")}
                    </Button>
                  </ListFieldHeader>
                  {(ports ?? []).map((port, index) => (
                    <FieldSet key={index}>
                      <FieldLegend className="sr-only">
                        {t("workspace.portMappingNumber", { number: index + 1 })}
                      </FieldLegend>
                      <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
                        <Field>
                          <FieldLabel htmlFor={"external-" + index}>
                            {t("help.hostPort")}
                          </FieldLabel>
                          <Input
                            id={"external-" + index}
                            type="number"
                            min={1}
                            max={65535}
                            required
                            value={port.published || ""}
                            onChange={(event) =>
                              setPorts(
                                ports?.map((item, i) =>
                                  i === index
                                    ? { ...item, published: event.target.valueAsNumber || 0 }
                                    : item,
                                ),
                              )
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={"internal-" + index}>
                            {t("help.containerPort")}
                          </FieldLabel>
                          <Input
                            id={"internal-" + index}
                            type="number"
                            min={1}
                            max={65535}
                            required
                            value={port.target || ""}
                            onChange={(event) =>
                              setPorts(
                                ports?.map((item, i) =>
                                  i === index
                                    ? { ...item, target: event.target.valueAsNumber || 0 }
                                    : item,
                                ),
                              )
                            }
                          />
                        </Field>
                        <EnumField
                          label={t("help.protocol")}
                          value={port.protocol}
                          values={options.protocols}
                          change={(protocol) =>
                            setPorts(
                              ports?.map((item, i) => (i === index ? { ...item, protocol } : item)),
                            )
                          }
                        />
                        <EnumField
                          label={t("help.listenScope")}
                          value={port.exposure}
                          values={options.exposure}
                          change={(exposure) =>
                            setPorts(
                              ports?.map((item, i) => (i === index ? { ...item, exposure } : item)),
                            )
                          }
                        />
                      </div>
                      <div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setPorts(ports?.filter((_, i) => i !== index))}
                        >
                          {t("workspace.removePort")}
                        </Button>
                      </div>
                    </FieldSet>
                  ))}
                  <Issue error={portError && t(portError)} />
                  <SectionActions revert={revert} disabled={busy || !networkDirty} />
                </FieldGroup>
              </form>
            </TabsContent>
          )}
          <TabsContent keepMounted value="environment">
            {(visitedEnvironment || section === "environment") && environment}
            <div className="mt-3">{revert}</div>
          </TabsContent>
          <TabsContent keepMounted value="startup">
            <StartupSettings {...formProps} edit={scopedEdit("startup")} />
          </TabsContent>
          <TabsContent keepMounted value="resources">
            <ResourceSettings {...formProps} edit={scopedEdit("resources")} />
          </TabsContent>
          <TabsContent keepMounted value="mounts">
            <MountForm {...formProps} edit={scopedEdit("mounts")} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

function NewService({
  host,
  hostId,
  available,
  edit,
}: {
  host: Host;
  hostId: string;
  available: boolean;
  edit: (id: string, value: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [networks, setNetworks] = useState([options.network[0]]);
  const [source, setSource] = useState("");
  const [customTarget, setCustomTarget] = useState<string>();
  const latest = source.trim().endsWith(":latest");
  const defaultTarget = suggestedDeploymentTag(source);
  async function stageService(values: FormData) {
    const id = String(values.get("service")).trim();
    const image = readImage(values);
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id) || id in host.services)
      throw new MessageError("workspace.enterAnUnusedServiceName");
    if (!validImage(image)) throw new MessageError("workspace.invalidImage");
    const initialEnv = await readInitialEnvironment(values, hostId, id, host);
    await edit(id, {
      image,
      ...(initialEnv ? { initialEnv } : {}),
      compose: { networks, ...(initialEnv ? { env_file: serviceEnvFiles(id) } : {}) },
    });
  }
  const add = useMutation({
    mutationFn: (work: Promise<void>) => work,
    onSuccess: () => setOpen(false),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (add.isPending) return;
        if (next) {
          setSource("");
          setCustomTarget(undefined);
          setNetworks([options.network[0]]);
          add.reset();
        }
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Plus data-icon="inline-start" />
        {t("workspace.addService")}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("workspace.addService")}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate(stageService(new FormData(event.currentTarget)));
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-service">{t("workspace.serviceName")}</FieldLabel>
              <Input id="new-service" name="service" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-source">{t("help.imageSource")}</FieldLabel>
              <Input
                id="new-source"
                name="source"
                required
                value={source}
                onChange={(e) => setSource(e.target.value)}
                aria-describedby={latest ? "new-source-feedback" : undefined}
              />
              {latest && (
                <ResolveLatestImage
                  id="new-source-feedback"
                  key={source.trim()}
                  source={source.trim()}
                  onResolved={setSource}
                />
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="new-target">{t("help.deploymentTag")}</FieldLabel>
              <Input
                id="new-target"
                name="target"
                required
                value={customTarget ?? defaultTarget}
                onChange={(event) => {
                  const value = event.target.value;
                  setCustomTarget(value === defaultTarget ? undefined : value);
                }}
              />
            </Field>
            <NetworkField hostNetworks={host.networks} value={networks} change={setNetworks} />
            <fieldset disabled={add.isPending}>
              <InitialEnvironmentFields suggestPassword source={source} available={available} />
            </fieldset>
            <Issue error={add.error} />
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={!networks.length || add.isPending || latest}>
              {t("workspace.stageNewService")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
