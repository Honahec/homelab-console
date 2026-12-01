import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createTwoFilesPatch } from "diff";
import { useMutation } from "@tanstack/react-query";
import { Box, FileCode2, Plus, Server, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import type { Snapshot } from "@/lib/api";
import { ServiceEnvironment } from "./ServiceEnvironment";
import { AddHost, HostOperations } from "./Servers";
import { cue, options, validImage, validPort } from "@/lib/cue";
import type { Host, Service } from "@/lib/cue";
import { EnumField, Issue, NetworkField } from "./Controls";
import {
  RemoveService,
  NetworkSettings,
  ResourceSettings,
  StartupSettings,
  MountForm,
  SiteSettings,
} from "./AdvancedForms";
import type { Edit } from "./AdvancedForms";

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
  const [selectedHost, selectHost] = useState("");
  const hostId = selectedHost in hosts ? selectedHost : Object.keys(hosts)[0];
  const host = hosts[hostId];
  if (!host)
    return (
      <Card>
        <CardContent className="flex justify-between gap-3">
          当前没有已登记的服务器。
          <AddHost snapshot={snapshot} onChange={onChange} />
        </CardContent>
      </Card>
    );
  const path = "config/" + hostId + ".cue";
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">服务器</h1>
        <div className="flex flex-wrap gap-2">
          <AddHost snapshot={snapshot} onChange={onChange} />
          <Button
            variant="outline"
            onClick={() => onDeploy(hostId)}
            disabled={deploying || host.metadata.lifecycle !== "active"}
          >
            <Terminal data-icon="inline-start" />
            发布此主机
          </Button>
        </div>
      </div>
      <RadioGroup
        aria-label="选择服务器"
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
                <FieldDescription>
                  {id} · {Object.keys(item.services).length} 个服务
                </FieldDescription>
                {["pending", "retiring"].includes(item.metadata.lifecycle) && (
                  <Badge variant="secondary">
                    {item.metadata.lifecycle === "pending" ? "待初始化" : "退役中"}
                  </Badge>
                )}
              </FieldContent>
              <RadioGroupItem value={id} aria-labelledby={`server-name-${id}`} />
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      {snapshot.files[path] && (
        <HostEditor
          key={[snapshot.revision, hostId].join("/")}
          redeploy={
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              disabled={deploying}
              onClick={() => onDeploy(hostId)}
            >
              重新部署此主机
            </Button>
          }
          path={path}
          hostId={hostId}
          host={host}
          snapshot={snapshot}
          onChange={onChange}
        />
      )}
    </div>
  );
}

type ChangeDraft = { title: string; source: string };

function HostEditor({
  redeploy,
  path,
  hostId,
  host,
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
  const [tab, setTab] = useState("services");
  const focusOperations = useRef(false);
  const original = snapshot.files[path];
  const [source, setSource] = useState(original);
  const [restart, setRestart] = useState(host.restart);
  const [selectedService, selectService] = useState("");
  const services = Object.keys(host.services);
  const serviceId = services.includes(selectedService) ? selectedService : services[0];
  const [draft, setDraft] = useState<ChangeDraft>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = useMutation({
    mutationFn: (change: ChangeDraft) =>
      api<{ number: number }>("changes", { revision: snapshot.revision, host: hostId, ...change }),
    onSuccess: ({ number }) => onChange(number),
  });

  async function preview(updated: string, title: string) {
    if (updated === original) throw new Error("配置没有变更。");
    await cue({ action: "inspect", files: { ...snapshot.files, [path]: updated } });
    submit.reset();
    setDraft({ source: updated, title });
    setPreviewOpen(true);
  }

  async function previewEdit(...[label, fieldPath, values, remove]: Parameters<Edit>) {
    setError(undefined);
    const updated = await cue<string>({
      action: "edit",
      source: original,
      path: ["hosts", hostId, ...fieldPath],
      values,
      remove,
    });
    await preview(updated, "config(" + hostId + "): " + label);
  }

  const edit: Edit = async (...args) => {
    try {
      await previewEdit(...args);
    } catch (caught) {
      setError(caught);
    }
  };

  async function previewSource(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    try {
      const updated = await cue<string>({ action: "format", source });
      await preview(updated, "config(" + hostId + "): update host");
    } catch (caught) {
      setError(caught);
    }
  }

  return (
    <section aria-label={host.metadata.name} className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold">{host.metadata.name}</h2>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="服务器配置" className="h-auto flex-wrap">
          <TabsTrigger value="services">服务</TabsTrigger>
          <TabsTrigger value="sites">站点</TabsTrigger>
          <TabsTrigger value="settings">主机设置</TabsTrigger>
          <TabsTrigger value="source">CUE</TabsTrigger>
        </TabsList>
        <TabsContent value="services" className="pt-2">
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(220px,0.8fr)_minmax(0,2fr)]">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>服务</CardTitle>
                <CardAction>
                  <NewService
                    host={host}
                    edit={(id, value) =>
                      previewEdit("add service " + id, ["services"], { [id]: value })
                    }
                  />
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 px-2">
                {services.length === 0 ? (
                  <p className="px-2 text-sm text-muted-foreground">暂无服务。</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>名称</TableHead>
                        <TableHead>网络</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {services.map((id) => (
                        <TableRow
                          key={id}
                          className="cursor-pointer"
                          data-state={id === serviceId ? "selected" : undefined}
                          onClick={() => selectService(id)}
                        >
                          <TableCell>
                            <Button variant="ghost" size="sm" aria-pressed={id === serviceId}>
                              {id}
                            </Button>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {host.services[id].compose.networks?.join(" · ") ??
                              host.services[id].compose.network_mode ??
                              "默认"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            {serviceId && (
              <ServiceEditor
                key={serviceId}
                environment={
                  <ServiceEnvironment
                    hostId={hostId}
                    revision={snapshot.revision}
                    host={host}
                    serviceId={serviceId}
                    configureHost={() => {
                      focusOperations.current = true;
                      setTab("settings");
                    }}
                    redeploy={redeploy}
                  />
                }
                serviceId={serviceId}
                host={host}
                edit={edit}
              />
            )}
          </div>
        </TabsContent>
        <TabsContent value="sites" className="pt-2">
          <SiteSettings host={host} edit={edit} />
        </TabsContent>
        <TabsContent value="settings" className="flex flex-col gap-4 pt-2">
          <Card>
            <CardHeader>
              <CardTitle>主机设置</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void edit("update restart policy", [], { restart });
                }}
              >
                <FieldGroup>
                  <EnumField
                    label="重启策略"
                    value={restart}
                    values={options.restart}
                    change={setRestart}
                  />
                  <div>
                    <Button type="submit">预览变更</Button>
                  </div>
                </FieldGroup>
              </form>
            </CardContent>
          </Card>
          <section
            aria-label="部署连接与运维"
            tabIndex={-1}
            ref={(node) => {
              if (node && focusOperations.current) {
                focusOperations.current = false;
                node.focus();
                node.scrollIntoView({ block: "start" });
              }
            }}
          >
            <HostOperations hostId={hostId} host={host} snapshot={snapshot} onChange={onChange} />
          </section>
        </TabsContent>
        <TabsContent value="source" className="pt-2">
          <Card>
            <CardHeader>
              <CardTitle>CUE 源文件</CardTitle>
              <CardDescription className="font-mono">{path}</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={previewSource}>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="cue-source">主机配置</FieldLabel>
                    <Textarea
                      id="cue-source"
                      rows={12}
                      value={source}
                      onChange={(event) => setSource(event.target.value)}
                      spellCheck={false}
                      className="font-mono"
                    />
                  </Field>
                  <div>
                    <Button type="submit">格式化并预览</Button>
                  </div>
                </FieldGroup>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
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
              <DialogTitle>变更预览</DialogTitle>
              <DialogDescription className="wrap-anywhere font-mono">
                {draft.title}
              </DialogDescription>
            </DialogHeader>
            <div className="flex min-h-0 flex-col gap-3">
              <Issue error={submit.error} />
              <pre
                role="region"
                aria-label="配置差异"
                tabIndex={0}
                className="min-h-0 overflow-auto overscroll-contain rounded-lg bg-muted p-3 text-xs"
              >
                {createTwoFilesPatch(path, path, original, draft.source)}
              </pre>
            </div>
            <DialogFooter>
              <Button onClick={() => submit.mutate(draft)} disabled={submit.isPending}>
                {submit.isPending ? "正在创建…" : "创建变更请求"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}

function readImage(values: FormData): Service["image"] {
  return {
    source: String(values.get("source") ?? "").trim(),
    target: String(values.get("target") ?? "").trim(),
  };
}

function ServiceEditor({
  serviceId,
  host,
  environment,
  edit,
}: {
  environment: ReactNode;
  serviceId: string;
  host: Host;
  edit: Edit;
}) {
  const service = host.services[serviceId];
  const [visitedEnvironment, setVisitedEnvironment] = useState(false);
  const formProps = { serviceId, service, host, edit };
  const [image, setImage] = useState(service.image);
  const [imageErrors, setImageErrors] = useState<{ source?: string; target?: string }>({});
  const [ports, setPorts] = useState(service.ports);
  const [portError, setPortError] = useState("");

  function updateImage(field: keyof Service["image"], value: string) {
    setImage((current) => ({ ...current, [field]: value }));
    setImageErrors((current) => ({ ...current, [field]: undefined }));
  }

  function reviewImage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const updated = readImage(new FormData(event.currentTarget));
    setImage(updated);
    if (!validImage(updated)) {
      const invalidFields = validImage.errors?.map((error) => error.instancePath);
      setImageErrors({
        source: invalidFields?.includes("/source")
          ? "请输入带完整 @sha256: 摘要或 :sha- 提交标签的镜像地址。"
          : undefined,
        target: invalidFields?.includes("/target")
          ? "请输入有效的镜像名:标签，使用半角字符，并指定 latest 以外的标签。"
          : undefined,
      });
      return;
    }
    if (updated.source !== service.image.source && updated.target === service.image.target) {
      setImageErrors({ target: "更新镜像来源时，请使用新的部署标签。" });
      return;
    }
    setImageErrors({});
    void edit("update image for " + serviceId, ["services", serviceId, "image"], updated);
  }

  function reviewPorts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPortError("");
    if (!ports?.every((port) => validPort(port))) {
      setPortError("检查端口范围及协议。");
      return;
    }
    const [values, removed] = ports.length ? [{ ports }, undefined] : [undefined, ["ports"]];
    void edit("update ports for " + serviceId, ["services", serviceId], values, removed);
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Box aria-hidden="true" className="size-4" />
          {serviceId}
        </CardTitle>
        <CardAction>
          <RemoveService serviceId={serviceId} edit={edit} />
        </CardAction>
      </CardHeader>
      <CardContent className="@container flex min-w-0 flex-col gap-4">
        <Tabs
          defaultValue="image"
          onValueChange={(value) => {
            if (value === "environment") setVisitedEnvironment(true);
          }}
        >
          <TabsList
            aria-label="服务配置"
            className="grid w-full grid-cols-3 group-data-horizontal/tabs:h-auto @lg:inline-flex @lg:w-fit"
          >
            <TabsTrigger value="image">镜像</TabsTrigger>
            <TabsTrigger value="network">网络和端口</TabsTrigger>
            <TabsTrigger value="environment">环境变量</TabsTrigger>
            <TabsTrigger value="startup">启动与健康</TabsTrigger>
            <TabsTrigger value="resources">资源与权限</TabsTrigger>
            <TabsTrigger value="mounts">存储挂载</TabsTrigger>
          </TabsList>
          <TabsContent value="image">
            <form className="pt-4" onSubmit={reviewImage}>
              <FieldGroup>
                <Field data-invalid={Boolean(imageErrors.source)}>
                  <FieldLabel htmlFor="image-source">镜像来源</FieldLabel>
                  <Input
                    id="image-source"
                    name="source"
                    spellCheck={false}
                    value={image.source}
                    onChange={(event) => updateImage("source", event.target.value)}
                    aria-invalid={Boolean(imageErrors.source)}
                    aria-describedby="image-source-feedback"
                    className="font-mono"
                  />
                  {imageErrors.source ? (
                    <FieldError id="image-source-feedback">{imageErrors.source}</FieldError>
                  ) : (
                    <FieldDescription id="image-source-feedback">
                      要拉取的镜像地址，使用 SHA-256 摘要或 sha- 提交标签锁定版本。
                    </FieldDescription>
                  )}
                </Field>
                <Field data-invalid={Boolean(imageErrors.target)}>
                  <FieldLabel htmlFor="image-target">部署标签</FieldLabel>
                  <Input
                    id="image-target"
                    name="target"
                    spellCheck={false}
                    value={image.target}
                    onChange={(event) => updateImage("target", event.target.value)}
                    aria-invalid={Boolean(imageErrors.target)}
                    aria-describedby="image-target-feedback"
                    className="font-mono"
                  />
                  {imageErrors.target ? (
                    <FieldError id="image-target-feedback">{imageErrors.target}</FieldError>
                  ) : (
                    <FieldDescription id="image-target-feedback">
                      主机部署时使用的镜像名和标签。更换来源时也需更新此标签。
                    </FieldDescription>
                  )}
                </Field>
                <div>
                  <Button type="submit">
                    <FileCode2 data-icon="inline-start" />
                    预览变更
                  </Button>
                </div>
              </FieldGroup>
            </form>
          </TabsContent>
          {service && (
            <TabsContent keepMounted value="network" className="pt-4">
              <NetworkSettings {...formProps} />
              <FieldSeparator className="my-5" />
              {Object.entries(host.caddy.sites)
                .filter(([, site]) => site.kind === "proxy" && site.upstream.service === serviceId)
                .map(([domain]) => (
                  <Badge key={domain} variant="secondary">
                    {domain}
                  </Badge>
                ))}
              <form onSubmit={reviewPorts}>
                <FieldGroup>
                  {(ports ?? []).map((port, index) => (
                    <FieldSet key={index}>
                      <FieldLegend variant="label">端口映射 {index + 1}</FieldLegend>
                      <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
                        <Field>
                          <FieldLabel htmlFor={"external-" + index}>主机端口</FieldLabel>
                          <Input
                            aria-describedby={"external-hint-" + index}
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
                          <FieldDescription id={"external-hint-" + index}>
                            客户端连接到服务器的端口。
                          </FieldDescription>
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={"internal-" + index}>容器端口</FieldLabel>
                          <Input
                            aria-describedby={"internal-hint-" + index}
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
                          <FieldDescription id={"internal-hint-" + index}>
                            容器中应用实际监听的端口。
                          </FieldDescription>
                        </Field>
                        <EnumField
                          label="协议"
                          hint="选择应用使用的传输协议 TCP 或 UDP。"
                          value={port.protocol}
                          values={options.protocols}
                          change={(protocol) =>
                            setPorts(
                              ports?.map((item, i) => (i === index ? { ...item, protocol } : item)),
                            )
                          }
                        />
                        <EnumField
                          label="监听范围"
                          hint="loopback 仅本机可访问，public 绑定所有接口。"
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
                          移除此端口
                        </Button>
                      </div>
                    </FieldSet>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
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
                      添加端口
                    </Button>
                    <Button type="submit" disabled={ports === undefined}>
                      预览端口变更
                    </Button>
                  </div>
                  <Issue error={portError} />
                </FieldGroup>
              </form>
            </TabsContent>
          )}
          <TabsContent keepMounted value="environment" className="pt-4">
            {visitedEnvironment && environment}
          </TabsContent>
          <TabsContent keepMounted value="startup" className="pt-4">
            <StartupSettings {...formProps} />
          </TabsContent>
          <TabsContent keepMounted value="resources" className="pt-4">
            <ResourceSettings {...formProps} />
          </TabsContent>
          <TabsContent keepMounted value="mounts" className="pt-4">
            <MountForm {...formProps} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

function NewService({
  host,
  edit,
}: {
  host: Host;
  edit: (
    id: string,
    value: { image: Service["image"]; compose: { networks: string[] } },
  ) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [networks, setNetworks] = useState([options.network[0]]);
  const add = useMutation({
    mutationFn: async (values: FormData) => {
      const id = String(values.get("service")).trim();
      const image = readImage(values);
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(id) || id in host.services)
        throw new Error("请输入未使用的服务名。");
      if (!validImage(image)) throw new Error("请输入固定的镜像来源和独立的部署标签。");
      await edit(id, { image, compose: { networks } });
    },
    onSuccess: () => setOpen(false),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (add.isPending) return;
        if (next) {
          setNetworks([options.network[0]]);
          add.reset();
        }
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Plus data-icon="inline-start" />
        添加服务
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>添加服务</DialogTitle>
          <DialogDescription>配置镜像和网络，然后预览清单变更。</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate(new FormData(event.currentTarget));
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-service">服务名</FieldLabel>
              <Input id="new-service" name="service" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-source">镜像来源</FieldLabel>
              <Input id="new-source" name="source" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-target">部署标签</FieldLabel>
              <Input id="new-target" name="target" required />
            </Field>
            <NetworkField hostNetworks={host.networks} value={networks} change={setNetworks} />
            <Issue error={add.error} />
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={!networks.length || add.isPending}>
              预览新增服务
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
