import { useId, useState } from "react";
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
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldSet,
  FieldLegend,
  FieldContent,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { logSizePattern, options } from "@/lib/cue";
import type { Endpoint, Host, Mount, Service, Site } from "@/lib/cue";
import { EnumField, Issue, NetworkField, ReferenceField } from "./Controls";

export type Edit = (
  label: string,
  path: string[],
  values?: Record<string, unknown>,
  remove?: string[],
) => Promise<void>;

type ServiceFormProps = { host: Host; serviceId: string; service: Service; edit: Edit };

export function RemoveService({ serviceId, edit }: Pick<ServiceFormProps, "serviceId" | "edit">) {
  const [removeOpen, setRemoveOpen] = useState(false);
  return (
    <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" />}>
        移除服务
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>移除 {serviceId}？</AlertDialogTitle>
          <AlertDialogDescription>
            合并后从 Compose 配置移除该服务。CUE 会检查站点和服务依赖。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setRemoveOpen(false);
              void edit("remove " + serviceId, ["services"], undefined, [serviceId]);
            }}
          >
            预览移除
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

export function NetworkSettings(props: ServiceFormProps) {
  const {
    host,
    service: { compose },
  } = props;
  const [mode, setMode] = useState(compose.network_mode ?? "");
  const [networks, setNetworks] = useState(compose.networks ?? []);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void previewCompose(props, "update networks", {
          network_mode: mode || undefined,
          networks: !mode && networks.length ? networks : undefined,
        });
      }}
    >
      <FieldGroup>

        <EnumField
          label="网络模式"
          hint="默认使用容器网络。host 共用主机网络，none 关闭容器的外部网络连接。"
          value={mode}
          values={["", ...options.networkMode]}
          change={setMode}
        />
        {!mode && (
          <NetworkField
            hint="可同时加入多个网络。同一网络中的服务可通过服务名称互相访问。"
            hostNetworks={host.networks}
            value={networks}
            change={setNetworks}
          />
        )}
        <div>
          <Button type="submit">预览网络变更</Button>
        </div>
      </FieldGroup>
    </form>
  );
}

export function StartupSettings(props: ServiceFormProps) {
  const {
    host,
    serviceId,
    service: { compose },
  } = props;
  const [dependency, setDependency] = useState("");
  const [depends, setDepends] = useState(compose.depends_on ?? {});
  const [healthType, setHealthType] = useState(compose.healthcheck?.test[0] ?? "");
  const [command, setCommand] = useState(compose.healthcheck?.test.slice(1).join("\n") ?? "");
  const [interval, setInterval] = useState(compose.healthcheck?.interval ?? "30s");
  const [timeout, setTimeout] = useState(compose.healthcheck?.timeout ?? "5s");
  const [startPeriod, setStartPeriod] = useState(compose.healthcheck?.start_period ?? "");
  const [retries, setRetries] = useState(String(compose.healthcheck?.retries ?? 3));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void previewCompose(props, "update startup settings", {
          depends_on: Object.keys(depends).length ? depends : undefined,
          healthcheck: healthType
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
            : undefined,
        });
      }}
    >
      <FieldGroup>

        <FieldSet>
          <FieldLegend>服务依赖</FieldLegend>
          {Object.entries(depends).map(([name, settings]) => (
            <div className="flex flex-wrap items-end gap-2" key={name}>
              <EnumField
                label={name}
                hint="可等待依赖服务启动、通过健康检查或成功执行完毕。"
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
                移除依赖
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-2">
            <ReferenceField
              label="依赖服务"
              hint="选择此服务启动前需要就绪的同主机服务。"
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
              添加依赖
            </Button>
          </div>
        </FieldSet>
        <FieldSet>
          <FieldLegend>健康检查</FieldLegend>
          <EnumField
            label="健康检查方式"
            hint="默认沿用镜像设置。CMD 直接执行程序，CMD-SHELL 通过容器内的 shell 执行。"
            value={healthType}
            values={["", ...options.health]}
            change={setHealthType}
          />
          {healthType && (
            <>
              <TextField
                label={healthType === "CMD" ? "命令和参数" : "Shell 命令"}
                hint={
                  healthType === "CMD"
                    ? "首行是程序，其余每行一个参数。返回 0 表示健康。"
                    : "输入一条 shell 命令，返回 0 表示健康。"
                }
                value={command}
                change={setCommand}
                multiline={healthType === "CMD"}
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label="探测间隔"
                  hint="两次检查之间的等待时间，如 30s。"
                  value={interval}
                  change={setInterval}
                  required
                />
                <TextField
                  label="超时时间"
                  hint="一次检查可运行的最长时间，如 5s。"
                  value={timeout}
                  change={setTimeout}
                  required
                />
                <TextField
                  label="启动宽限"
                  hint="启动时暂不累计探测失败的时间，如 20s。"
                  value={startPeriod}
                  change={setStartPeriod}
                />
                <TextField
                  label="重试次数"
                  hint="连续失败达到此次数时，容器被标记为不健康。"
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
        <div>
          <Button type="submit">预览启动配置变更</Button>
        </div>
      </FieldGroup>
    </form>
  );
}

export function ResourceSettings(props: ServiceFormProps) {
  const {
    service: { compose },
  } = props;
  const [memory, setMemory] = useState(compose.mem_limit ?? "");
  const [processes, setProcesses] = useState(String(compose.pids_limit ?? ""));
  const logOptions = compose.logging.options;
  const [logSize, setLogSize] = useState(logOptions["max-size"]);
  const [logFiles, setLogFiles] = useState(logOptions["max-file"]);
  const [caps, setCaps] = useState(compose.cap_add ?? []);
  const [readOnly, setReadOnly] = useState(Boolean(compose.read_only));
  const readOnlyId = useId();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void previewCompose(props, "update resources and permissions", {
          mem_limit: memory || undefined,
          pids_limit: processes ? Number(processes) : undefined,
          cap_add: caps.length ? caps : undefined,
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
            label="内存限制"
            hint="容器可使用的最大内存，如 256m 或 1g。留空则不设置此上限。"
            value={memory}
            change={setMemory}
            placeholder="例如 256m"
          />
          <TextField
            label="进程数限制"
            hint="容器内可同时存在的进程和线程总数。留空则不设置此上限。"
            value={processes}
            change={setProcesses}
            type="number"
            min={1}
          />
        </div>
        <FieldSet>
          <FieldLegend>日志轮转</FieldLegend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label="单个日志大小"
              hint="单个日志文件达到此大小后轮转，如 10m。"
              value={logSize}
              change={setLogSize}
              pattern={logSizePattern}
              placeholder="例如 10m"
              required
            />
            <TextField
              label="保留日志数"
              hint="最多保留的日志文件总数，包含当前文件。"
              value={logFiles}
              change={setLogFiles}
              type="number"
              min={1}
              required
            />
          </div>
        </FieldSet>
        <Field>
          <FieldLabel>运行权限</FieldLabel>
          <ToggleGroup
            multiple
            variant="outline"
            value={caps}
            onValueChange={setCaps}
            aria-label="运行权限"
            aria-describedby={readOnlyId + "-caps"}
          >
            {options.capability.map((cap) => (
              <ToggleGroupItem key={cap} value={cap}>
                {cap}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <FieldDescription id={readOnlyId + "-caps"}>
            NET_ADMIN 允许管理网络接口和路由，NET_RAW 允许使用原始套接字。
          </FieldDescription>
        </Field>
        <Field orientation="horizontal">
          <Switch
            aria-describedby={readOnlyId + "-hint"}
            id={readOnlyId}
            checked={readOnly}
            onCheckedChange={setReadOnly}
          />
          <FieldContent>
            <FieldLabel htmlFor={readOnlyId}>只读根文件系统</FieldLabel>
            <FieldDescription id={readOnlyId + "-hint"}>
              阻止写入容器根文件系统。可写挂载仍可保存数据。
            </FieldDescription>
          </FieldContent>
        </Field>
        <div>
          <Button type="submit">预览资源与权限变更</Button>
        </div>
      </FieldGroup>
    </form>
  );
}

export function MountForm({
  service,
  serviceId,
  host,
  edit,
}: {
  service: Service;
  serviceId: string;
  host: Host;
  edit: Edit;
}) {
  const [mounts, setMounts] = useState(service.mounts ?? []);
  const replace = (index: number, mount: Mount) =>
    setMounts(mounts.map((item, i) => (i === index ? mount : item)));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void edit(
          "update mounts",
          ["services", serviceId],
          mounts.length ? { mounts } : undefined,
          mounts.length ? undefined : ["mounts"],
        );
      }}
    >
      <FieldGroup>
        {mounts.length === 0 && (
          <FieldDescription>
            尚未配置挂载。添加主机目录或命名卷，让容器在重建后继续使用同一份数据。
          </FieldDescription>
        )}
        {mounts.map((mount, index) => (
          <div key={index} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
            <EnumField
              label="挂载类型"
              hint="bind 使用主机路径，volume 使用 Docker 管理的命名卷。"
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
              label="访问模式"
              hint="ro 允许读取，rw 同时允许写入。"
              value={mount.access}
              values={options.access}
              change={(access) => replace(index, { ...mount, access })}
            />
            {mount.kind === "bind" ? (
              <TextField
                label="主机路径"
                hint="服务器上要挂入容器的文件或目录路径。"
                value={mount.path}
                change={(path) => replace(index, { ...mount, path })}
                required
              />
            ) : (
              <ReferenceField
                label="命名卷"
                hint="选择主机配置中已声明的卷来保存数据。"
                value={mount.name}
                values={Object.keys(host.topLevel?.volumes ?? {})}
                change={(name) => replace(index, { ...mount, name })}
              />
            )}
            <TextField
              label="容器路径"
              hint="应用在容器内访问这份数据的绝对路径。"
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
                移除此挂载
              </Button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setMounts([...mounts, { kind: "bind", path: "", target: "", access: "rw" }])
            }
          >
            添加挂载
          </Button>
          <Button type="submit">预览挂载变更</Button>
        </div>
      </FieldGroup>
    </form>
  );
}

export function SiteSettings({ host, edit }: { host: Host; edit: Edit }) {
  const [selection, select] = useState<string | null>(null);
  const sites = Object.keys(host.caddy.sites);
  return (
    <Card>
      <CardHeader>
        <CardTitle>站点</CardTitle>
        <CardAction>
          <Button variant="outline" size="sm" onClick={() => select("")}>
            <Plus data-icon="inline-start" />
            添加站点
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {sites.length ? (
          <ReferenceField
            label="已有站点"
            value={selection ?? ""}
            values={sites}
            change={(value) => select(value || null)}
          />
        ) : (
          <p className="text-sm text-muted-foreground">暂无站点。</p>
        )}
        {selection !== null && (
          <SiteForm key={selection} original={selection} host={host} edit={edit} />
        )}
      </CardContent>
    </Card>
  );
}

function SiteForm({ original, host, edit }: { original: string; host: Host; edit: Edit }) {
  const [domain, setDomain] = useState(original);
  const [error, setError] = useState("");
  const [site, setSite] = useState<Site>(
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
          setError("这个域名已有站点，请从已有站点中选择它。");
          return;
        }
        void edit(
          (original ? "update site " : "add site ") + name,
          ["caddy", "sites"],
          { [name]: site },
          original && original !== name ? [original] : undefined,
        );
      }}
    >
      <FieldGroup>
        <TextField label="域名" value={domain} change={setDomain} required />
        <EnumField
          label="站点类型"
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
            label="响应内容"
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
                  label="匹配路径"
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
                    移除路由
                  </Button>
                </div>
              </div>
            ))}
            <TextField
              label="未匹配时的响应码"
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
                添加路由
              </Button>
            </div>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{original ? "预览站点变更" : "预览新增站点"}</Button>
          {original && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                void edit("remove site " + original, ["caddy", "sites"], undefined, [original])
              }
            >
              预览移除站点
            </Button>
          )}
        </div>
        <Issue error={error} />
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
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <ReferenceField
        label="上游服务"
        value={value.service}
        values={services}
        change={(service) => change({ ...value, service })}
      />
      <TextField
        label="上游端口"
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
  label,
  value,
  change,
  multiline,
  hint,
  ...props
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  multiline?: boolean;
  hint?: string;
  type?: "number";
  min?: number;
  max?: number;
  placeholder?: string;
  pattern?: string;
  required?: boolean;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? (
        <Textarea
          id={id}
          aria-describedby={hint ? id + "-hint" : undefined}
          value={value}
          required={props.required}
          onChange={(event) => change(event.target.value)}
          placeholder="每行一个参数，首行为命令"
        />
      ) : (
        <Input
          id={id}
          aria-describedby={hint ? id + "-hint" : undefined}
          value={value}
          onChange={(event) => change(event.target.value)}
          {...props}
        />
      )}
      {hint && <FieldDescription id={id + "-hint"}>{hint}</FieldDescription>}
    </Field>
  );
}
