import { navigate, positiveId, useLocationParams } from "./lib/navigation";
import { projectId, ApiError } from "./lib/api";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";
import type { Change, ChangeDetail, DeploymentSource, Run } from "@/lib/api";
import { Status } from "./Status";
import { Issue } from "./Controls";

function ChangeStatus({ change }: { change: Change }) {
  if (change.merged) return <Status value="merged" />;
  if (change.state === "closed") return <Status value="closed" />;
  return <Status value={change.draft ? "draft" : "open"} />;
}

function ImageReview({ body }: { body: string }) {
  const [summary, ...services] = body.split("\n## ");
  if (services.length === 0) {
    return <p className="wrap-anywhere whitespace-pre-wrap">{body}</p>;
  }

  const links = /^https:\/\/github\.com\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+\/(releases(?:\/tag\/[a-zA-Z0-9.+-]+)?|compare\/[a-f0-9.]+)$/;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="font-medium">{summary.split("\n").filter(Boolean).at(1)}</p>
      {services.map((service) => {
        const [heading, ...lines] = service.split("\n");
        const inspection = lines.indexOf("### 镜像校验");
        const notes = inspection < 0 ? lines : lines.slice(0, inspection);
        return (
          <div key={heading} className="min-w-0 space-y-2">
            <h3 className="font-semibold">{heading}</h3>
            <p className="wrap-anywhere whitespace-pre-wrap">
              {notes.map((line, index) => (
                <span key={index}>
                  {links.test(line) ? (
                    <a href={line} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                      {line.includes("/compare/") ? "查看上游提交差异" : "查看上游发布说明"}
                    </a>
                  ) : line}
                  {"\n"}
                </span>
              ))}
            </p>
            {inspection >= 0 && (
              <details className="rounded-md border px-3 py-2">
                <summary className="cursor-pointer font-medium">镜像校验详情</summary>
                <p className="mt-2 wrap-anywhere whitespace-pre-wrap text-sm text-muted-foreground">
                  {lines.slice(inspection + 1).join("\n")}
                </p>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Changes({
  number,
  onSelect,
  revision,
}: {
  number?: number;
  onSelect: (n?: number) => void;
  revision?: string;
}) {
  const list = useQuery({
    queryKey: ["changes"],
    queryFn: () => api<{ changes: Change[] }>("changes"),
  });
  const detail = useQuery({
    queryKey: ["changes", number],
    queryFn: () => api<ChangeDetail>("changes/" + number),
    enabled: number !== undefined,
    refetchInterval: number === undefined ? false : 8000,
  });
  const client = useQueryClient();
  const action = useMutation({
    mutationFn: (operation: "approve" | "merge" | "cancel") =>
      api("changes/" + number + "/" + operation, { head: detail.data?.head }),
    onSuccess: (_result, operation) => {
      if (operation !== "cancel") void client.invalidateQueries({ queryKey: ["config"] });
      return client.invalidateQueries({ queryKey: ["changes"] });
    },
  });
  const rollback = useMutation({
    mutationFn: () => api<{ number: number }>("changes/" + number + "/rollback", { revision }),
    onSuccess: ({ number: reverted }) => onSelect(reverted),
  });
  const isOpen = detail.data?.state === "open" && !detail.data.merged;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight">变更审阅</h1>
      <Issue error={(number === undefined ? list.error : detail.error) || action.error || rollback.error} />
      {detail.isFetching && !detail.data && number !== undefined && (
        <Spinner aria-label="正在读取变更" />
      )}
      {detail.data ? (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="wrap-anywhere">{detail.data.title}</CardTitle>
            <CardDescription className="font-mono">{detail.data.head.slice(0, 7)}</CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => onSelect(undefined)}>
                返回列表
              </Button>
              <ChangeStatus change={detail.data} />
              {isOpen && (
                <Status
                  value={detail.data.check ?? "awaiting_check"}
                  prefix={detail.data.check ? "校验" : undefined}
                />
              )}
              {detail.data.merged && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!revision || rollback.isPending}
                  onClick={() => rollback.mutate()}
                >
                  创建回滚变更
                </Button>
              )}
              {isOpen && !detail.data.draft && (
                <>
                  {detail.data.canApprove && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => action.mutate("approve")}
                      disabled={action.isPending}
                    >
                      批准
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => action.mutate("merge")}
                    disabled={detail.data.check !== "success" || action.isPending}
                  >
                    合并到 main
                  </Button>
                </>
              )}
              {isOpen && (
                <AlertDialog
                  onOpenChange={(open) => {
                    if (open) action.reset();
                  }}
                >
                  <AlertDialogTrigger
                    render={<Button size="sm" variant="outline" disabled={action.isPending} />}
                  >
                    取消变更
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>取消变更 #{number}？</AlertDialogTitle>
                      <AlertDialogDescription>
                        确认后将关闭此变更请求，审阅记录仍可查看。
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    {action.variables === "cancel" && <Issue error={action.error} />}
                    <AlertDialogFooter>
                      <AlertDialogCancel>继续审阅</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        disabled={action.isPending}
                        onClick={() => action.mutate("cancel")}
                      >
                        {action.isPending ? "正在取消…" : "确认取消"}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
            <section className="grid gap-2 border-t pt-3" aria-label="审阅记录">
              <h2 className="text-sm font-semibold">审阅记录</h2>
              {detail.data.reviews.length > 0 ? (
                <ul className="divide-y">
                  {detail.data.reviews.map((review) => {
                    const imageReview =
                      review.reviewer === "github-actions[bot]" &&
                      review.body.startsWith("镜像对比 · ");
                    return (
                      <li key={review.id} className="grid min-w-0 gap-2 py-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{review.reviewer}</span>
                          <Status value={imageReview ? "image_review" : review.state} />
                          {review.revision && (
                            <span className="font-mono text-sm text-muted-foreground">
                              {review.revision.slice(0, 7)}
                            </span>
                          )}
                          <time dateTime={review.submittedAt} className="text-sm text-muted-foreground">
                            {new Date(review.submittedAt).toLocaleString("zh-CN")}
                          </time>
                        </div>
                        {imageReview ? (
                          <ImageReview body={review.body} />
                        ) : (
                          review.body && <p className="wrap-anywhere whitespace-pre-wrap">{review.body}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">暂无审阅记录。</p>
              )}
            </section>
            {detail.data.files.map((file) => (
              <div key={file.filename} className="flex min-w-0 flex-col gap-1">
                <h2 className="wrap-anywhere font-mono text-sm">{file.filename}</h2>
                <pre className="max-h-96 overflow-auto rounded-lg bg-muted p-3 text-sm/6">
                  {file.patch}
                </pre>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : number !== undefined ? (
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => onSelect(undefined)}>返回列表</Button>
          {detail.isError && <Button onClick={() => void detail.refetch()}>重试读取变更</Button>}
        </div>
      ) : (
        <Card>
          <CardContent>
            {list.isError && !list.data ? <Button variant="outline" onClick={()=>void list.refetch()}>重试读取变更</Button> : list.isPending ? (
              <Spinner aria-label="正在读取变更" />
            ) : list.data?.changes.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>变更</TableHead>
                    <TableHead>状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.data.changes.map((pull) => (
                    <TableRow key={pull.number}>
                      <TableCell className="whitespace-normal">
                        <Button variant="ghost" className="h-auto max-w-full justify-start py-1.5 text-left text-base/6 wrap-anywhere whitespace-normal" onClick={() => onSelect(pull.number)}>
                          #{pull.number} {pull.title}
                        </Button>
                      </TableCell>
                      <TableCell>
                        <ChangeStatus change={pull} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-sm text-muted-foreground">暂无通过控制台提交的变更。</p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function Deployments({
  revision,
  onChange,
}: {
  revision?: string;
  onChange: (pull: number) => void;
}) {
  const selected = positiveId(useLocationParams().get("run"));
  function openRun(run: number) {
    navigate({ page: "deployments", run }, {
      replace: selected !== undefined,
      state: { fromDeploymentList: selected === undefined || history.state?.fromDeploymentList === true },
    });
  }
  function closeRun() {
    if (history.state?.fromDeploymentList) history.back();
    else navigate({ page: "deployments", run: undefined }, { replace: true });
  }
  const popup = useRef<HTMLDivElement>(null);
  const runs = useQuery({
    queryKey: ["deployments"],
    queryFn: () => api<{ runs: Run[] }>("deployments"),
    refetchInterval: 10000,
  });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight">部署记录</h1>
      <Issue error={runs.error} />
      <Dialog open={selected !== undefined} onOpenChange={(open) => { if (!open && selected !== undefined) closeRun(); }}>
        <Card>
          <CardHeader>
            <CardTitle>GitHub Actions</CardTitle>
          </CardHeader>
          <CardContent className="@container">
            {runs.isError && !runs.data ? <Button variant="outline" onClick={()=>void runs.refetch()}>重试读取部署记录</Button> : runs.isPending ? (
              <Spinner aria-label="正在读取部署记录" />
            ) : !runs.data?.runs.length ? <p>暂无部署记录。</p> : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>部署内容</TableHead>
                    <TableHead className="hidden @2xl:table-cell">版本</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead className="hidden @2xl:table-cell">开始时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(runs.data?.runs ?? []).map((run) => (
                    <TableRow
                      key={run.id}
                      className="cursor-pointer"
                      onClick={(event) => {
                        if (event.target instanceof Element && !event.target.closest("button")) {
                          event.currentTarget
                            .querySelector<HTMLButtonElement>('[data-slot="dialog-trigger"]')
                            ?.click();
                        }
                      }}
                    >
                      <TableCell className="w-full whitespace-normal">
                        <DialogTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-auto max-w-full flex-col items-start gap-1 px-0 py-1 text-left text-base/6 whitespace-normal"
                            />
                          }
                          onClick={() => openRun(run.id)}
                        >
                          <span className="wrap-anywhere">{run.source.title}</span>
                          <span className="text-sm font-normal text-muted-foreground">
                            {run.source.pull && <span>PR #{run.source.pull} · </span>}
                            {run.source.manual && <span>手动发布 · </span>}
                            #{run.id}
                          </span>
                        </DialogTrigger>
                        <div className="flex flex-wrap gap-x-2 text-sm text-muted-foreground @2xl:hidden">
                          <span className="font-mono">{run.revision.slice(0, 7)}</span>
                          <time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString("zh-CN")}</time>
                        </div>
                      </TableCell>
                      <TableCell className="hidden font-mono @2xl:table-cell">{run.revision.slice(0, 7)}</TableCell>
                      <TableCell>
                        <Status value={run.conclusion ?? run.status} />
                      </TableCell>
                      <TableCell className="hidden @2xl:table-cell"><time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString("zh-CN")}</time></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        {selected !== undefined && (
          <DialogContent
            ref={popup}
            initialFocus={popup}
            className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-4xl"
          >
            <DialogHeader className="pr-8">
              <DialogTitle>运行 #{selected}</DialogTitle>
              <DialogDescription className="sr-only">主机部署结果和任务日志</DialogDescription>
            </DialogHeader>
            <DeploymentDetail
              key={selected}
              id={selected}
              revision={revision}
              onChange={onChange}
              onDispatch={(next) => { if (Number(new URLSearchParams(location.search).get("run")) === selected) openRun(next); }}
            />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

interface RunDetail {
  superseded?: boolean;
  status: string | null;
  revision: string;
  source: DeploymentSource;
  results: {
    host: string;
    revision: string;
    state: string;
    observedAt: string;
    environmentFiles: string[];
    previousRevision?: string;
    managed?: boolean;
  }[];
  jobs: { id: number; name: string; status: string; conclusion: string | null }[];
}

function DeploymentDetail({
  id,
  revision,
  onDispatch,
  onChange,
}: {
  id: number;
  revision?: string;
  onDispatch: (id: number) => void;
  onChange: (pull: number) => void;
}) {
  const [job, selectJob] = useState<number>();
  const client = useQueryClient();
  const retry = useMutation({
    mutationFn: (target: { host: string; revision: string }) =>
      api<{ id: number }>("deployments", target),
    onSuccess: ({ id: nextRun }) => {
      onDispatch(nextRun);
      void client.invalidateQueries({ queryKey: ["deployments"], exact: true });
    },
  });
  const run = useQuery({
    queryKey: ["deployments", id],
    queryFn: () => api<RunDetail>("deployments/" + id),
    refetchInterval: (entry) => (entry.state.data?.status === "completed" ? false : 8000),
  });
  const cleanupHosts = run.data?.status === "completed"
    ? run.data.results.filter((result) => result.managed && result.state === "verified")
        .map((result) => result.host).sort()
    : [];
  const entries = useQuery({
    queryKey: ["legacy-entries", projectId, cleanupHosts],
    queryFn: () => {
      const params = new URLSearchParams(cleanupHosts.map((host) => ["host", host]));
      return api<Record<string, number>>("hosts/legacy/entries?" + params);
    },
    enabled: cleanupHosts.length > 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const rows = (run.data?.results ?? []).map((result) => ({
    result,
    canRetry: run.data?.status === "completed" && result.state !== "verified" &&
      result.state !== "superseded" && revision === result.revision,
    legacyCount: entries.isSuccess && !entries.isFetching ? entries.data[result.host] ?? 0 : 0,
  }));
  const showActions = rows.some(({ canRetry, legacyCount }) => canRetry || legacyCount > 0);
  const log = useQuery({
    queryKey: ["deployments", id, job],
    queryFn: () => api<{ log: string }>("deployments/" + id + "/log/" + job),
    enabled: job !== undefined,
  });
  const dispatchedHost = sessionStorage.getItem("deployment:" + projectId + ":" + id);
  const awaiting = dispatchedHost && !run.data && (!run.error || (run.error instanceof ApiError && run.error.status === 404));
  const source = run.data?.source;
  const consolePull = source?.consoleChange ? source.pull : undefined;
  return (
    <div
      role="region"
      aria-label="运行结果"
      tabIndex={0}
      className="flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain [&>*]:shrink-0"
    >
      <Issue error={(!awaiting && run.error) || log.error || retry.error} />
      {awaiting && <p role="status">{dispatchedHost} 的部署任务已提交，等待 GitHub Actions 确认…</p>}
      {run.isPending && <Spinner aria-label="正在读取发布结果" />}
      {run.data?.superseded && <p role="status">部署配置已有更新，本次未操作服务器。</p>}
      {run.data && source && (
        <div className="flex flex-col items-start gap-2">
          <p className="wrap-anywhere text-base/6 font-medium">{source.title}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {consolePull ? (
              <Button variant="outline" size="sm" onClick={() => onChange(consolePull)}>
                查看变更 #{consolePull}
              </Button>
            ) : source.pull && <span>PR #{source.pull}</span>}
            {source.manual && <Badge variant="secondary">手动发布</Badge>}
            <span className="font-mono">{run.data.revision.slice(0, 7)}</span>
          </div>
        </div>
      )}
      {entries.isError && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          {entries.error instanceof ApiError && entries.error.status === 403
            ? "无法检查旧条目，请检查 GitHub App 的仓库 Variables 和 Secrets 权限。"
            : "无法读取仓库级 Actions 旧条目。"}
          <Button variant="outline" size="sm" onClick={() => void entries.refetch()}>重新检查</Button>
        </div>
      )}
      {rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>主机</TableHead>
              <TableHead>本次版本</TableHead>
              <TableHead>结果</TableHead>
              <TableHead>最近验证</TableHead>
              {showActions && <TableHead>操作</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ result, canRetry, legacyCount }) => (
              <TableRow key={result.host}>
                <TableCell>{result.host}</TableCell>
                <TableCell className="font-mono">{result.revision.slice(0, 7)}</TableCell>
                <TableCell>
                  <Status value={result.state} />
                  {result.environmentFiles.length > 0 && (
                    <ul className="mt-2 space-y-1 font-mono text-sm text-muted-foreground">
                      {result.environmentFiles.map((file) => (
                        <li key={file}>{file}</li>
                      ))}
                    </ul>
                  )}
                </TableCell>
                <TableCell className="font-mono">
                  {(result.state === "verified"
                    ? result.revision
                    : result.previousRevision
                  )?.slice(0, 7) ?? "—"}
                </TableCell>
                {showActions && (
                  <TableCell>
                    {canRetry && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={retry.isPending}
                        onClick={() => retry.mutate({ host: result.host, revision: result.revision })}
                      >
                        重试部署
                      </Button>
                    )}
                    {legacyCount > 0 && (
                      <LegacyCleanupDialog
                        host={result.host}
                        run={id}
                        count={legacyCount}
                        onCleaned={() => void entries.refetch()}
                      />
                    )}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="flex flex-wrap gap-2">
        {run.data?.jobs.map((entry) => (
          <Button
            key={entry.id}
            variant="outline"
            size="sm"
            className="h-auto max-w-full py-1 text-left wrap-anywhere whitespace-normal"
            disabled={entry.status !== "completed"}
            onClick={() => selectJob(entry.id)}
          >
            {entry.name} 日志
          </Button>
        ))}
      </div>
      {job !== undefined &&
        (log.data ? (
          <pre className="max-h-96 overflow-auto rounded-lg bg-muted p-3 text-sm/6">
            {log.data.log}
          </pre>
        ) : (
          log.isPending && <Spinner aria-label="正在读取日志" />
        ))}
    </div>
  );
}

function LegacyCleanupDialog({ host, run, count, onCleaned }: {
  host: string;
  run: number;
  count: number;
  onCleaned: () => void;
}) {
  const [open, setOpen] = useState(false);
  const cleanup = useMutation({
    mutationFn: () => api("hosts/" + host + "/cleanup-legacy", { run }),
    onSuccess: () => {
      setOpen(false);
      onCleaned();
    },
  });
  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen, event) => {
        if (cleanup.isPending) {
          event.cancel();
          return;
        }
        if (nextOpen) cleanup.reset();
        setOpen(nextOpen);
      }}
    >
      <AlertDialogTrigger render={<Button size="sm" variant="ghost" />}>
        清理旧条目（{count}）
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>清理 {host} 的旧条目？</AlertDialogTitle>
          <AlertDialogDescription>
            删除此主机剩余的仓库级 Actions 旧条目。后续发布使用 production 中的新凭据。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Issue error={cleanup.error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cleanup.isPending}>取消</AlertDialogCancel>
          <AlertDialogAction disabled={cleanup.isPending} onClick={() => cleanup.mutate()}>
            {cleanup.isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
            {cleanup.isPending ? "正在清理…" : "清理"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
