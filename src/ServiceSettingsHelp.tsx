import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  PopoverDescription,
} from "@/components/ui/popover";
import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const settings = {
  image: {
    title: "镜像",
    fields: {
      镜像来源: "主机从此地址拉取镜像。使用 SHA-256 摘要或 sha- 提交标签锁定版本。",
      部署标签: "主机为拉取的镜像设置此标签，Compose 通过它启动容器。更换来源时也需更新部署标签。",
    },
  },
  network: {
    title: "网络和端口",
    fields: {
      网络模式: "默认使用容器网络。host 共用主机网络，none 关闭容器的外部网络连接。",
      容器网络: "可加入多个网络。同一网络中的服务可通过服务名称互相访问。",
      主机端口: "客户端连接服务器时使用的端口。请求会转发到对应的容器端口。",
      容器端口: "应用在容器内监听的端口。",
      协议: "选择应用使用的传输协议 TCP 或 UDP。",
      监听范围: "loopback 仅允许本机连接。public 在所有接口上监听，外部可达性取决于主机的防火墙。",
    },
  },
  environment: {
    title: "环境变量",
    fields: {
      服务变量: "来自服务环境文件。选择「设置新值」可更新它。",
      主机变量: "可供多个服务引用。写入前可在弹窗中查看受影响的服务。",
      "Compose 固定值": "直接写在私库配置中，通过配置变更修改。",
      主机变量未声明: "服务引用了此变量，但主机配置尚未声明它。先在私库配置中添加声明。",
      新值: "浏览器加密后提交。主机写入成功后，重新部署以应用新值。",
    },
  },
  startup: {
    title: "启动与健康",
    fields: {
      依赖服务: "选择部署在同一主机上的服务，并设置本服务启动前需满足的条件。",
      依赖条件:
        "service_started 等待启动，service_healthy 等待健康检查通过，service_completed_successfully 等待成功退出。",
      健康检查方式: "默认沿用镜像设置。CMD 直接执行程序，CMD-SHELL 使用容器内的 shell。",
      命令和参数: "CMD 的首行是程序，其余每行一个参数。返回 0 表示健康。",
      "Shell 命令": "CMD-SHELL 执行一条 shell 命令。返回 0 表示健康。",
      探测间隔: "两次检查之间的等待时间，如 30s。",
      超时时间: "一次检查可运行的最长时间，如 5s。",
      启动宽限: "启动时暂不累计探测失败的时间，如 20s。",
      重试次数: "连续失败达到此次数时，容器被标记为不健康。",
    },
  },
  resources: {
    title: "资源与权限",
    fields: {
      内存限制: "容器可使用的最大内存，如 256m 或 1g。留空则不设置此上限。",
      进程数限制: "容器内可同时存在的进程和线程总数。留空则不设置此上限。",
      单个日志大小: "单个日志文件达到此大小后轮转，如 10m。",
      保留日志数: "最多保留的日志文件总数，包含当前文件。",
      运行权限: "NET_ADMIN 允许管理网络接口和路由，NET_RAW 允许使用原始套接字。",
      只读根文件系统: "阻止写入容器根文件系统。可写挂载仍可保存数据。",
    },
  },
  mounts: {
    title: "存储挂载",
    fields: {
      挂载类型: "bind 挂入服务器上的文件或目录，volume 使用 Docker 管理的命名卷。",
      访问模式: "ro 允许读取，rw 同时允许写入。",
      主机路径: "使用 bind 时，填写服务器上要挂入的文件或目录路径。",
      命名卷: "使用 volume 时，选择主机配置中已声明的卷。",
      容器路径: "应用在容器内访问挂载数据的绝对路径。",
    },
  },
};

export type SettingsSection = keyof typeof settings;

export function ServiceSettingsHelp({ section }: { section: SettingsSection }) {
  const { title, fields } = settings[section];
  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" variant="ghost" size="sm" />}>
        <CircleHelp data-icon="inline-start" />
        配置说明
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}配置说明</DialogTitle>
        </DialogHeader>
        <dl className="grid gap-4">
          {Object.entries(fields).map(([name, description]) => (
            <div key={name} className="grid gap-1">
              <dt className="text-sm font-medium">{name}</dt>
              <dd className="wrap-anywhere text-sm text-muted-foreground">{description}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

export function FieldHelp({ name }: { name: "运行权限" | "健康检查方式" }) {
  const content =
    name === "运行权限" ? settings.resources.fields[name] : settings.startup.fields[name];
  return (
    <Popover>
      <PopoverTrigger
        render={<Button type="button" size="icon-sm" variant="ghost" aria-label={name + "说明"} />}
      >
        <CircleHelp />
      </PopoverTrigger>
      <PopoverContent align="start">
        <PopoverTitle>{name}</PopoverTitle>
        <PopoverDescription>{content}</PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}
