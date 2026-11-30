import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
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
import { version } from "../package.json";

type Status = {
  current: string;
  latest: string;
  breaking: boolean;
  deploymentFiles: boolean;
  managed: boolean;
  releases: { tag: string; notes: string }[];
};
const project = "https://github.com/Honahec/homelab-console";

export function ConsoleUpdate({ projectName }: { projectName?: string }) {
  const signedIn = Boolean(projectName);
  const [includeStarter, setIncludeStarter] = useState(true);
  const [acknowledged, setAcknowledged] = useState("");
  const status = useQuery({
    queryKey: ["console-update"],
    queryFn: () => api<Status>("console/update"),
    staleTime: 60_000,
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
      if (projectName && status.data?.deploymentFiles && includeStarter)
        await starter.mutateAsync(tag);
      return api<{ commit: string }>("console/update", {
        tag,
        acknowledgeBreaking: acknowledged === tag,
      });
    },
  });
  const info = status.data;
  const available = Boolean(info?.releases.length);
  return (
    <Dialog>
      <DialogTrigger
        render={<Button variant={!signedIn && available ? "outline" : "ghost"} size="sm" />}
      >
        {signedIn ? (
          <>
            {available && <span aria-hidden="true" className="size-2 rounded-full bg-info" />}v
            {version}
            <span className="sr-only">{available ? "，发现更新，查看详情" : "，查看更新"}</span>
          </>
        ) : available ? (
          "发现更新 " + info?.latest
        ) : (
          "中台 v" + version
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>中台更新</DialogTitle>
        </DialogHeader>
        {status.isPending && <p role="status">正在检查更新…</p>}
        <Issue error={status.error || update.error || starter.error} />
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
        {info && !available && <p>当前没有可安装的更新。</p>}
        {info?.releases.map(({ tag, notes }) => (
          <section key={tag} className="grid gap-2">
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
        {available && info && (
          <>
            {info.deploymentFiles && <p><strong>本次更新包含私库部署文件的变更。</strong></p>}
            {info.breaking && (
              <Alert>
                <AlertDescription>
                  此次升级包含破坏性变更。请先阅读上方的迁移步骤。
                </AlertDescription>
              </Alert>
            )}
            {update.isSuccess ? (
              <p role="status">
                <a href={update.data.commit} className="underline">
                  部署分支已更新
                </a>
                。请在 Cloudflare 查看构建结果，完成后刷新中台。
              </p>
            ) : !signedIn ? (
              <p>登录后可发起更新。</p>
            ) : info.managed ? (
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
                        ? "点击下方确认更新，中台会先创建或复用 PR，并在这里显示查看链接，然后开始更新中台。"
                        : "如需稍后创建 PR，升级后点击侧栏「切换项目」→「同步私库部署文件」。"}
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
                  disabled={update.isPending || (info.breaking && acknowledged !== info.latest)}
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
