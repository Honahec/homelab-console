import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { EditMark, editState } from "./EditMark";
import { clearFormDrafts, DraftScope, useFormDraft } from "./lib/form-draft";
import { FieldHelp } from "./ServiceSettingsHelp";
import { useContext, useId, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Plus } from "lucide-react";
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldSet,
  FieldLegend,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { logSizePattern, options, volumeNamePattern } from "@/lib/cue";
import type { Endpoint, Host, Mount, Service, Site } from "@/lib/cue";
import { EnumField, Issue, ListFieldHeader, ReferenceField, SectionActions } from "./Controls";

export type Edit = (
  label: string,
  path: string[],
  values?: Record<string, unknown>,
  remove?: string[],
  next?: { path: string[]; values?: Record<string, unknown>; remove?: string[] },
) => Promise<boolean>;

type ServiceFormProps = {
  busy: boolean;
  revert: ReactNode;
  original?: Service;
  host: Host;
  serviceId: string;
  service: Service;
  edit: Edit;
};

export function RemoveService({ serviceId, edit }: Pick<ServiceFormProps, "serviceId" | "edit">) {
  const { t } = useTranslation();
  const [removeOpen, setRemoveOpen] = useState(false);
  return (
    <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" />}>
        {t("forms.removeService")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("forms.removeServiceid", { serviceId })}</AlertDialogTitle>
          <AlertDialogDescription>{t("forms.removeServiceDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("activity.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setRemoveOpen(false);
              void edit("remove " + serviceId, ["services"], undefined, [serviceId]);
            }}
          >
            {t("forms.stageRemoval")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function previewCompose(
  { serviceId, service, edit }: ServiceFormProps,
  label: string,
  changes: Partial<Service["compose"]>,
) {
  const values: Record<string, unknown> = {};
  const remove: string[] = [];
  for (const [key, value] of Object.entries(changes)) {
    if (JSON.stringify(value) === JSON.stringify(service.compose[key as keyof Service["compose"]]))
      continue;
    if (value === undefined) remove.push(key);
    else values[key] = value;
  }
  return edit(label, ["services", serviceId, "compose"], values, remove);
}

export function StartupSettings(props: ServiceFormProps) {
  const { t } = useTranslation();
  const {
    host,
    serviceId,
    service: { compose },
  } = props;
  const [dependency, setDependency] = useFormDraft("startup/dependency", "");
  const [depends, setDepends] = useFormDraft("startup/depends", compose.depends_on ?? {});
  const [healthType, setHealthType] = useFormDraft(
    "startup/healthType",
    compose.healthcheck?.test[0] ?? "",
  );
  const [command, setCommand] = useFormDraft(
    "startup/command",
    compose.healthcheck?.test.slice(1).join("\n") ?? "",
  );
  const [interval, setInterval] = useFormDraft(
    "startup/interval",
    compose.healthcheck?.interval ?? "30s",
  );
  const [timeout, setTimeout] = useFormDraft(
    "startup/timeout",
    compose.healthcheck?.timeout ?? "5s",
  );
  const [startPeriod, setStartPeriod] = useFormDraft(
    "startup/startPeriod",
    compose.healthcheck?.start_period ?? "",
  );
  const [retries, setRetries] = useFormDraft(
    "startup/retries",
    String(compose.healthcheck?.retries ?? 3),
  );
  const health = compose.healthcheck;
  const healthChanged =
    healthType !== (health?.test[0] ?? "") ||
    (Boolean(healthType) &&
      (command !== (health?.test.slice(1).join("\n") ?? "") ||
        interval !== (health?.interval ?? "30s") ||
        timeout !== (health?.timeout ?? "5s") ||
        startPeriod !== (health?.start_period ?? "") ||
        Number(retries) !== (health?.retries ?? 3)));
  const dependencies = compose.depends_on ?? {};
  const dependsChanged =
    Object.keys(depends).length !== Object.keys(dependencies).length ||
    Object.entries(depends).some(
      ([name, value]) => value.condition !== dependencies[name]?.condition,
    );
  const canStage = !props.busy && (dependsChanged || healthChanged);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!canStage) return;
        const changes: Partial<Service["compose"]> = {};
        if (dependsChanged) changes.depends_on = Object.keys(depends).length ? depends : undefined;
        if (healthChanged) {
          changes.healthcheck = healthType
            ? {
                test: [
                  healthType,
                  ...(healthType === "CMD-SHELL" ? [command] : command.split("\n").filter(Boolean)),
                ],
                interval,
                timeout,
                retries: Number(retries),
                ...(startPeriod ? { start_period: startPeriod } : {}),
              }
            : undefined;
        }
        void previewCompose(props, "update startup settings", changes);
      }}
    >
      <FieldGroup>
        <FieldSet>
          <FieldLegend>
            {t("forms.serviceDependencies")}
            <EditMark
              state={editState(
                props.original?.compose.depends_on ?? {},
                compose.depends_on ?? {},
                depends,
              )}
            />
          </FieldLegend>
          {Object.entries(depends).map(([name, settings]) => (
            <div className="flex flex-wrap items-end gap-2" key={name}>
              <EnumField
                label={name}

                values={options.dependency}
                value={settings.condition}
                change={(condition) => setDepends({ ...depends, [name]: { condition } })}
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  setDepends(
                    Object.fromEntries(Object.entries(depends).filter(([item]) => item !== name)),
                  )
                }
              >
                {t("forms.removeDependency")}
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-2">
            <ReferenceField
              label={t("forms.dependency")}

              value={dependency}
              values={Object.keys(host.services).filter(
                (name) => name !== serviceId && !(name in depends),
              )}
              change={setDependency}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!dependency}
              onClick={() => {
                setDepends({ ...depends, [dependency]: { condition: options.dependency[0] } });
                setDependency("");
              }}
            >
              {t("forms.addDependency")}
            </Button>
          </div>
        </FieldSet>
        <FieldSet>
          <FieldLegend>
            {t("forms.healthCheck")}
            <FieldHelp field="healthMethod" />
          </FieldLegend>
          <EnumField
            label={t("forms.healthCheckMethod")}
            state={editState(
              props.original?.compose.healthcheck?.test[0] ?? "",
              compose.healthcheck?.test[0] ?? "",
              healthType,
            )}

            value={healthType}
            values={["", ...options.health]}
            change={setHealthType}
          />
          {healthType && (
            <>
              <TextField
                state={editState(
                  props.original?.compose.healthcheck?.test.slice(1).join("\n") ?? "",
                  compose.healthcheck?.test.slice(1).join("\n") ?? "",
                  command,
                )}
                label={
                  healthType === "CMD" ? t("forms.commandAndArguments") : t("forms.shellCommand")
                }
                value={command}
                change={setCommand}
                multiline={healthType === "CMD"}
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label={t("forms.interval")}
                  state={editState(
                    props.original?.compose.healthcheck?.interval ?? "30s",
                    compose.healthcheck?.interval ?? "30s",
                    interval,
                  )}

                  value={interval}
                  change={setInterval}
                  required
                />
                <TextField
                  label={t("forms.timeout")}
                  state={editState(
                    props.original?.compose.healthcheck?.timeout ?? "5s",
                    compose.healthcheck?.timeout ?? "5s",
                    timeout,
                  )}

                  value={timeout}
                  change={setTimeout}
                  required
                />
                <TextField
                  label={t("forms.startPeriod")}
                  state={editState(
                    props.original?.compose.healthcheck?.start_period ?? "",
                    compose.healthcheck?.start_period ?? "",
                    startPeriod,
                  )}

                  value={startPeriod}
                  change={setStartPeriod}
                />
                <TextField
                  label={t("forms.retries")}
                  state={editState(
                    String(props.original?.compose.healthcheck?.retries ?? 3),
                    String(compose.healthcheck?.retries ?? 3),
                    retries,
                  )}

                  value={retries}
                  change={setRetries}
                  type="number"
                  min={1}
                  required
                />
              </div>
            </>
          )}
        </FieldSet>
        <SectionActions revert={props.revert} disabled={!canStage} />
      </FieldGroup>
    </form>
  );
}

export function ResourceSettings(props: ServiceFormProps) {
  const { t } = useTranslation();
  const {
    service: { compose },
  } = props;
  const [memory, setMemory] = useFormDraft("resources/memory", compose.mem_limit ?? "");
  const [processes, setProcesses] = useFormDraft(
    "resources/processes",
    String(compose.pids_limit ?? ""),
  );
  const logOptions = compose.logging.options;
  const [logSize, setLogSize] = useFormDraft("resources/logSize", logOptions["max-size"]);
  const [logFiles, setLogFiles] = useFormDraft("resources/logFiles", logOptions["max-file"]);
  const [caps, setCaps] = useFormDraft("resources/caps", compose.cap_add ?? []);
  const [readOnly, setReadOnly] = useFormDraft("resources/readOnly", Boolean(compose.read_only));
  const readOnlyId = useId();
  const capState = editState(
    [...(props.original?.compose.cap_add ?? [])].sort(),
    [...(compose.cap_add ?? [])].sort(),
    [...caps].sort(),
  );
  const resourcesChanged =
    memory !== (compose.mem_limit ?? "") ||
    (processes ? Number(processes) : undefined) !== compose.pids_limit ||
    logSize !== logOptions["max-size"] ||
    logFiles !== logOptions["max-file"] ||
    capState === "unstaged" ||
    readOnly !== Boolean(compose.read_only);
  const canStage = !props.busy && resourcesChanged;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!canStage) return;
        void previewCompose(props, "update resources and permissions", {
          mem_limit: memory || undefined,
          pids_limit: processes ? Number(processes) : undefined,
          cap_add: capState === "unstaged" ? (caps.length ? caps : undefined) : compose.cap_add,
          read_only: readOnly ? true : compose.read_only === undefined ? undefined : false,
          logging: {
            ...compose.logging,
            options: { ...logOptions, "max-size": logSize, "max-file": logFiles },
          },
        });
      }}
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t("forms.memoryLimit")}
            state={editState(
              props.original?.compose.mem_limit ?? "",
              compose.mem_limit ?? "",
              memory,
            )}
            pattern="[1-9][0-9]*[kmg]"

            value={memory}
            change={setMemory}
            placeholder={t("forms.eG256m")}
          />
          <TextField
            label={t("forms.processLimit")}
            state={editState(
              String(props.original?.compose.pids_limit ?? ""),
              String(compose.pids_limit ?? ""),
              processes,
            )}

            value={processes}
            change={setProcesses}
            type="number"
            min={1}
          />
        </div>
        <FieldSet>
          <FieldLegend>{t("forms.logRotation")}</FieldLegend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label={t("forms.maxLogFileSize")}
              state={editState(
                props.original?.compose.logging.options["max-size"],
                logOptions["max-size"],
                logSize,
              )}

              value={logSize}
              change={setLogSize}
              pattern={logSizePattern}
              placeholder={t("forms.eG10m")}
              required
            />
            <TextField
              label={t("forms.logFilesToKeep")}
              state={editState(
                props.original?.compose.logging.options["max-file"],
                logOptions["max-file"],
                logFiles,
              )}

              value={logFiles}
              change={setLogFiles}
              type="number"
              min={1}
              required
            />
          </div>
        </FieldSet>
        <Field>
          <div className="flex items-center gap-1">
            <FieldLabel>{t("forms.linuxCapabilities")}</FieldLabel>
            <EditMark state={capState} />
            <FieldHelp field="capabilities" />
          </div>
          <ToggleGroup
            multiple
            variant="outline"
            value={caps}
            onValueChange={setCaps}
            aria-label={t("forms.linuxCapabilities")}
          >
            {options.capability.map((cap) => (
              <ToggleGroupItem key={cap} value={cap}>
                {cap}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        <Field orientation="horizontal">
          <Switch id={readOnlyId} checked={readOnly} onCheckedChange={setReadOnly} />
          <FieldLabel htmlFor={readOnlyId}>{t("forms.readOnlyRootFilesystem")}</FieldLabel>
          <EditMark
            state={editState(
              Boolean(props.original?.compose.read_only),
              Boolean(compose.read_only),
              readOnly,
            )}
          />
        </Field>
        <SectionActions revert={props.revert} disabled={!canStage} />
      </FieldGroup>
    </form>
  );
}

function mountFields(mount: Mount) {
  return [mount.kind, mount.kind === "bind" ? mount.path : mount.name, mount.target, mount.access];
}

type MountDraft = Mount & { createVolume?: true };

export function MountForm({
  busy,
  revert,
  original,
  service,
  serviceId,
  host,
  edit,
}: ServiceFormProps) {
  const { t } = useTranslation();
  const [mounts, setMounts] = useFormDraft<MountDraft[]>("mounts/mounts", service.mounts ?? []);
  const declaredVolumes = host.topLevel?.volumes ?? {};
  const newVolumes = new Set<string>();
  for (const mount of mounts) {
    if (mount.kind === "volume" && mount.createVolume && !Object.hasOwn(declaredVolumes, mount.name)) {
      newVolumes.add(mount.name);
    }
  }
  const volumeNames = [...Object.keys(declaredVolumes), ...newVolumes];
  const mountState = editState(
    original?.mounts?.map(mountFields) ?? [],
    service.mounts?.map(mountFields) ?? [],
    mounts.map(mountFields),
  );
  const canStage =
    !busy && mountState === "unstaged" && mounts.every((mount) => mount.kind === "bind" || mount.name);
  const replace = (index: number, mount: MountDraft) =>
    setMounts(mounts.map((item, i) => (i === index ? mount : item)));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!canStage) return;
        const updated = mounts.map(({ createVolume: _createVolume, ...mount }) => mount);
        void edit(
          "update mounts",
          ["services", serviceId],
          updated.length ? { mounts: updated } : undefined,
          updated.length ? undefined : ["mounts"],
          newVolumes.size
            ? {
                path: ["topLevel", "volumes"],
                values: Object.fromEntries(Array.from(newVolumes, (name) => [name, {}])),
              }
            : undefined,
        );
      }}
    >
      <FieldGroup>
        <ListFieldHeader title={t("forms.mounts")} state={mountState}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setMounts([...mounts, { kind: "bind", path: "", target: "", access: "rw" }])
            }
          >
            <Plus data-icon="inline-start" />
            {t("forms.addMount")}
          </Button>
        </ListFieldHeader>
        {mounts.length === 0 && <FieldDescription>{t("forms.noMounts")}</FieldDescription>}
        {mounts.map((mount, index) => (
          <div key={index} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
            <EnumField
              label={t("forms.mountType")}

              value={mount.kind}
              values={options.mount}
              change={(kind) => {
                const { target, access } = mount;
                replace(
                  index,
                  kind === "bind"
                    ? { kind, path: "", target, access }
                    : { kind: "volume", name: "", target, access },
                );
              }}
            />
            <EnumField
              label={t("forms.accessMode")}

              value={mount.access}
              values={options.access}
              change={(access) => replace(index, { ...mount, access })}
            />
            {mount.kind === "bind" ? (
              <TextField
                label={t("forms.hostPath")}

                value={mount.path}
                change={(path) => replace(index, { ...mount, path })}
                required
              />
            ) : (
              <div className="flex min-w-0 items-end gap-2">
                <div className="min-w-0 flex-1">
                  <ReferenceField
                    label={t("forms.namedVolume")}
                    value={mount.name}
                    values={volumeNames}
                    change={(name) =>
                      replace(index, {
                        ...mount,
                        name,
                        createVolume: newVolumes.has(name) ? true : undefined,
                      })
                    }
                  />
                </div>
                <CreateVolume
                  busy={busy}
                  names={volumeNames}
                  onCreate={(name) => replace(index, { ...mount, name, createVolume: true })}
                />
              </div>
            )}
            <TextField
              label={t("forms.containerPath")}

              value={mount.target}
              change={(target) => replace(index, { ...mount, target })}
              required
            />
            <div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setMounts(mounts.filter((_, i) => i !== index))}
              >
                {t("forms.removeMount")}
              </Button>
            </div>
          </div>
        ))}
        <SectionActions revert={revert} disabled={!canStage} />
      </FieldGroup>
    </form>
  );
}

function CreateVolume({
  busy,
  names,
  onCreate,
}: {
  busy: boolean;
  names: string[];
  onCreate: (name: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setError("");
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button type="button" variant="outline" disabled={busy} />}>
        <Plus data-icon="inline-start" />
        {t("forms.newVolume")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("forms.createNamedVolume")}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (busy) return;
            const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
            if (!volumeNamePattern.test(name)) {
              setError("forms.invalidVolumeName");
              return;
            }
            if (names.includes(name)) {
              setError("forms.volumeNameInUse");
              return;
            }
            onCreate(name);
            setOpen(false);
          }}
        >
          <FieldGroup>
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={id}>{t("forms.volumeName")}</FieldLabel>
              <Input
                id={id}
                name="name"
                required
                aria-invalid={Boolean(error)}
                aria-describedby={error ? id + "-error" : undefined}
                onChange={() => setError("")}
              />
              {error && <FieldError id={id + "-error"}>{t(error)}</FieldError>}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("activity.cancel")}
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {t("forms.useNewVolume")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SiteSettings({
  host,
  committed,
  edit,
}: {
  host: Host;
  committed: Host;
  edit: Edit;
}) {
  const { t } = useTranslation();
  const [selection, select] = useState<string | null>(null);
  const sites = Object.keys(host.caddy.sites);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("forms.sites")}</CardTitle>
        <CardAction>
          <Button variant="outline" size="sm" onClick={() => select("")}>
            <Plus data-icon="inline-start" />
            {t("forms.addSite")}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {sites.length ? (
          <ReferenceField
            label={t("forms.existingSite")}
            value={selection ?? ""}
            values={sites}
            change={(value) => select(value || null)}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t("forms.noSites")}</p>
        )}
        {selection !== null && (!selection || sites.includes(selection)) && (
          <SiteForm
            key={selection}
            original={selection}
            committed={committed}
            host={host}
            edit={edit}
            select={select}
          />
        )}
      </CardContent>
    </Card>
  );
}

function SiteForm({
  committed,
  original,
  host,
  edit,
  select,
}: {
  original: string;
  committed: Host;
  host: Host;
  edit: Edit;
  select: (name: string | null) => void;
}) {
  const { t } = useTranslation();
  const scope = useContext(DraftScope);
  const form = "sites/form/" + original;
  const [domain, setDomain] = useFormDraft(form + "/domain", original);
  const [error, setError] = useState("");
  const [site, setSite] = useFormDraft<Site>(
    form + "/site",
    host.caddy.sites[original] ?? { kind: "proxy", upstream: { service: "", port: 80 } },
  );
  const upstreams = Object.keys(host.services).filter((name) =>
    host.services[name].compose.networks?.includes("edge"),
  );
  const empty = { service: "", port: 80 };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const name = domain.trim();
        setError("");
        if (name !== original && Object.hasOwn(host.caddy.sites, name)) {
          setError("forms.domainInUse");
          return;
        }
        void edit(
          (original ? "update site " : "add site ") + name,
          ["caddy", "sites"],
          { [name]: site },
          original && original !== name ? [original] : undefined,
        ).then((saved) => {
          if (saved) {
            clearFormDrafts(scope + "/" + form);
            select(name);
          }
        });
      }}
    >
      <FieldGroup>
        <TextField
          label={t("forms.domain")}
          state={editState(committed.caddy.sites[original] ? original : "", original, domain)}
          value={domain}
          change={setDomain}
          required
        />
        <EnumField
          label={t("forms.siteType")}
          value={site.kind}
          values={options.site}
          change={(kind) => {
            if (kind === "respond") setSite({ kind, response: "" });
            if (kind === "proxy") setSite({ kind, upstream: empty });
            if (kind === "routes")
              setSite({ kind, routes: [{ path: "/", upstream: empty }], fallbackStatus: 404 });
          }}
        />
        {site.kind === "respond" && (
          <TextField
            label={t("forms.responseBody")}
            value={site.response}
            change={(response) => setSite({ ...site, response })}
            required
          />
        )}
        {site.kind === "proxy" && (
          <Upstream
            value={site.upstream}
            services={upstreams}
            change={(upstream) => setSite({ ...site, upstream })}
          />
        )}
        {site.kind === "routes" && (
          <>
            {site.routes.map((route, index) => (
              <div key={index} className="flex flex-col gap-3 rounded-lg border p-3">
                <TextField
                  label={t("forms.matchPath")}
                  value={route.path}
                  change={(path) =>
                    setSite({
                      ...site,
                      routes: site.routes.map((item, i) =>
                        i === index ? { ...item, path } : item,
                      ),
                    })
                  }
                  required
                />
                <Upstream
                  value={route.upstream}
                  services={upstreams}
                  change={(upstream) =>
                    setSite({
                      ...site,
                      routes: site.routes.map((item, i) =>
                        i === index ? { ...item, upstream } : item,
                      ),
                    })
                  }
                />
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={site.routes.length < 2}
                    onClick={() =>
                      setSite({ ...site, routes: site.routes.filter((_, i) => i !== index) })
                    }
                  >
                    {t("forms.removeRoute")}
                  </Button>
                </div>
              </div>
            ))}
            <TextField
              label={t("forms.fallbackStatusCode")}
              type="number"
              min={400}
              max={599}
              value={String(site.fallbackStatus)}
              change={(value) => setSite({ ...site, fallbackStatus: Number(value) })}
              required
            />
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setSite({ ...site, routes: [...site.routes, { path: "/", upstream: empty }] })
                }
              >
                {t("forms.addRoute")}
              </Button>
            </div>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">
            {original ? t("forms.stageSiteChanges") : t("forms.stageNewSite")}
          </Button>
          <EditMark
            state={editState(
              committed.caddy.sites[original],
              host.caddy.sites[original],
              !original &&
                !domain &&
                site.kind === "proxy" &&
                !site.upstream.service &&
                site.upstream.port === 80
                ? undefined
                : site,
            )}
          />
          {original && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                void edit("remove site " + original, ["caddy", "sites"], undefined, [
                  original,
                ]).then((saved) => {
                  if (saved) {
                    clearFormDrafts(scope + "/" + form);
                    select(null);
                  }
                })
              }
            >
              {t("forms.stageSiteRemoval")}
            </Button>
          )}
        </div>
        <Issue error={error && t(error)} />
      </FieldGroup>
    </form>
  );
}

function Upstream({
  value,
  services,
  change,
}: {
  value: Endpoint;
  services: string[];
  change: (endpoint: Endpoint) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <ReferenceField
        label={t("forms.upstreamService")}
        value={value.service}
        values={services}
        change={(service) => change({ ...value, service })}
      />
      <TextField
        label={t("forms.upstreamPort")}
        type="number"
        min={1}
        max={65535}
        value={String(value.port)}
        change={(port) => change({ ...value, port: Number(port) })}
        required
      />
    </div>
  );
}

function TextField({
  state,
  label,
  value,
  change,
  multiline,
  ...props
}: {
  state?: ReturnType<typeof editState>;
  label: string;
  value: string;
  change: (value: string) => void;
  multiline?: boolean;
  type?: "number";
  min?: number;
  max?: number;
  placeholder?: string;
  pattern?: string;
  required?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <Field>
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <EditMark state={state} />
      </div>
      {multiline ? (
        <Textarea
          id={id}
          value={value}
          required={props.required}
          onChange={(event) => change(event.target.value)}
          placeholder={t("forms.commandPlaceholder")}
        />
      ) : (
        <Input id={id} value={value} onChange={(event) => change(event.target.value)} {...props} />
      )}
    </Field>
  );
}
