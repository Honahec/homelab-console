import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { Issue } from "./Controls";
import type { ConsoleDeployment } from "../shared/console-deployment";
import { version } from "../package.json";

type Status = {
  current: string;
  latest: string;
  breaking: boolean;
  deploymentFiles: boolean;
  managed: boolean;
  deployment: ConsoleDeployment | null;
  deploymentError?: string;
  releases: { tag: string; notes: string }[];
};
const project = "https://github.com/Honahec/homelab-console";

function DeploymentProgress({ deployment }: { deployment: ConsoleDeployment }) {
  const message = {
    waiting: "等待 Cloudflare 报告构建状态。",
    queued: "Cloudflare 构建已排队。",
    building: "Cloudflare 正在构建并部署控制台。",
    built: "Cloudflare 构建已通过，正在等待新版控制台响应。",
    failed: "Cloudflare 构建失败。请查看日志并在 Cloudflare 重试。",
    cancelled: "Cloudflare 构建未完成。请在 Cloudflare 检查或重试。",
    noAccess: "无法读取构建状态。请检查 GitHub App 的 Checks 读取权限。",
    unavailable: "暂时无法读取 Cloudflare 构建状态，稍后会自动检查。",
  }[deployment.state];
  return (
    <div className="grid gap-2 rounded-lg border p-3 text-sm">
      <p className="font-medium">{deployment.tag} 部署进度</p>
      <p role="status">{message}</p>
      <div className="flex flex-wrap gap-4">
        <a className="underline" href={deployment.commit} target="_blank" rel="noreferrer">
          查看更新提交
        </a>
        {deployment.details && (
          <a className="underline" href={deployment.details} target="_blank" rel="noreferrer">
            查看 Cloudflare 构建
          </a>
        )}
      </div>
    </div>
  );
}

export function ConsoleUpdate({ projectName }: { projectName: string }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [includeStarter, setIncludeStarter] = useState(true);
  const [acknowledged, setAcknowledged] = useState("");
  const status = useQuery({
    queryKey: ["console-update"],
    queryFn: () => api<Status>("console/update"),
    staleTime: 60_000,
    refetchInterval: (query) =>
      open && (query.state.data?.deployment || query.state.data?.deploymentError) ? 10_000 : false,
  });
  const starter = useMutation({
    mutationFn: (tag: string) =>
      api<{ pull: string | null }>("project/starter-update", {
        tag,
        acknowledgeBreaking: acknowledged === tag,
      }),
  });
  const update = useMutation({
    mutationFn: async (tag: string) => {
      const { data } = await status.refetch({ throwOnError: true });
      if (data?.deploymentError || data?.deployment || data?.current !== "v" + version) return;
      if (data.latest !== tag) throw new Error("目标版本已变化，请重新查看发布说明。");
      if (data.deploymentFiles && includeStarter) await starter.mutateAsync(tag);
      return api<{ commit: string }>("console/update", {
        tag,
        acknowledgeBreaking: acknowledged === tag,
      });
    },
    onSuccess: (result, tag) => {
      if (!result) return;
      client.setQueryData<Status>(
        ["console-update"],
        (current) =>
          current && {
            ...current,
            deployment: { tag, commit: result.commit, state: "waiting", details: null },
          },
      );
      void status.refetch();
    },
    onError: () => {
      void status.refetch();
    },
  });
  const info = status.data;
  const available = Boolean(info?.releases.length);
  const reload = info && info.current !== "v" + version;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void status.refetch();
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>
        {available && <span aria-hidden="true" className="size-2 rounded-full bg-info" />}v{version}
        {info?.deployment || reload ? (
          <span>{reload ? "刷新使用新版" : "部署进度"}</span>
        ) : (
          <span className="sr-only">{available ? "，发现更新，查看详情" : "，查看更新"}</span>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>控制台更新</DialogTitle>
        </DialogHeader>
        {status.isPending && <p role="status">正在检查更新…</p>}
        <Issue error={status.error || info?.deploymentError || update.error || starter.error} />
        {info?.deploymentFiles && starter.data && (
          <p role="status">
            {starter.data.pull ? (
              <a href={starter.data.pull} className="underline" target="_blank" rel="noreferrer">
                查看 {projectName} 的部署文件更新 PR ↗
              </a>
            ) : (
              "该仓库的部署文件已是目标版本。"
            )}
          </p>
        )}
        {reload && (
          <div className="grid justify-items-start gap-2">
            <p role="status">{info.current} 已上线。</p>
            <Button onClick={() => window.location.reload()}>刷新并使用新版</Button>
          </div>
        )}
        {!reload && info?.deployment && <DeploymentProgress deployment={info.deployment} />}
        {!reload && info && !available && <p>当前没有可安装的更新。</p>}
        {info?.releases.map(({ tag, notes }) => (
          <section key={tag} className="grid gap-2 text-base/6">
            <a
              className="font-medium underline"
              href={project + "/releases/tag/" + tag}
              target="_blank"
              rel="noreferrer"
            >
              {tag} 发布说明 ↗
            </a>
            <ul className="grid list-disc gap-1 pl-5">
              {(notes.split(/^### 中文\s*$/m)[1] ?? notes)
                .trim()
                .split(/\n(?=[-*] )/)
                .map((line, i) => (
                  <li key={i} className="whitespace-pre-line">
                    {line
                      .trim()
                      .replace(/^[-*] /, "")
                      .replaceAll("**", "")}
                  </li>
                ))}
            </ul>
          </section>
        ))}
        {!reload && available && info && !info.deployment && (
          <>
            {info.deploymentFiles && (
              <p>
                <strong>本次更新包含私库部署文件的变更。</strong>
              </p>
            )}
            {info.breaking && (
              <Alert>
                <AlertDescription>
                  此次升级包含破坏性变更。请先阅读上方的迁移步骤。
                </AlertDescription>
              </Alert>
            )}
            {info.managed ? (
              <>
                {info.deploymentFiles && (
                  <div className="grid gap-1">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        aria-describedby="private-pr-action"
                        className="mt-1"
                        checked={includeStarter}
                        disabled={update.isPending}
                        onChange={(e) => setIncludeStarter(e.target.checked)}
                      />
                      在 {projectName} 创建 Pull Request
                    </label>
                    <p id="private-pr-action" className="pl-5 text-sm text-muted-foreground">
                      {includeStarter
                        ? "确认后会先创建或复用 PR，并在这里显示链接，然后更新控制台。"
                        : "升级后打开原项目，点击部署文件提示中的「创建迁移 PR」。"}
                    </p>
                  </div>
                )}
                {info.breaking && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={acknowledged === info.latest}
                      onChange={(e) => setAcknowledged(e.target.checked ? info.latest : "")}
                    />
                    我已阅读迁移说明并准备好升级
                  </label>
                )}
                <Button
                  disabled={
                    status.isFetching ||
                    status.isError ||
                    !!info.deploymentError ||
                    update.isPending ||
                    (info.breaking && acknowledged !== info.latest)
                  }
                  onClick={() => update.mutate(info.latest)}
                >
                  {starter.isPending
                    ? "正在检查私库变更…"
                    : update.isPending
                      ? "正在更新部署分支…"
                      : "确认更新到 " + info.latest}
                </Button>
              </>
            ) : (
              <a
                className="underline"
                href={project + "/blob/latest/docs/setup.md#update-an-installed-console"}
              >
                查看此部署方式的更新说明
              </a>
            )}
          </>
        )}
        <Button
          variant="outline"
          aria-busy={status.isFetching}
          disabled={status.isFetching || update.isPending}
          onClick={() => void status.refetch()}
        >
          {status.isFetching && <Spinner data-icon="inline-start" aria-hidden="true" />}
          {status.isFetching ? "正在检查…" : "重新检查"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
