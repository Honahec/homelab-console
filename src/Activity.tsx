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
import type { ComponentProps } from "react";
import { Issue } from "./Controls";

const status: Record<string, { label: string; variant: ComponentProps<typeof Badge>["variant"] }> = {
  success: { label: "成功", variant: "success" },
  failure: { label: "失败", variant: "destructive" },
  timed_out: { label: "超时", variant: "destructive" },
  startup_failure: { label: "启动失败", variant: "destructive" },
  cancelled: { label: "已取消", variant: "secondary" },
  skipped: { label: "已跳过", variant: "secondary" },
  neutral: { label: "中性", variant: "secondary" },
  stale: { label: "已过期", variant: "secondary" },
  completed: { label: "结论不可用", variant: "secondary" },
  in_progress: { label: "进行中", variant: "info" },
  queued: { label: "排队中", variant: "info" },
  requested: { label: "已请求", variant: "info" },
  pending: { label: "待处理", variant: "info" },
  waiting: { label: "等待中", variant: "warning" },
  action_required: { label: "需要处理", variant: "warning" },
  verified: { label: "主机已验证", variant: "success" },
  missing_env: { label: "等待环境变量", variant: "warning" },
  failed: { label: "失败", variant: "destructive" },
  merged: { label: "已合并", variant: "success" },
  open: { label: "待审阅", variant: "warning" },
  draft: { label: "草稿", variant: "secondary" },
  closed: { label: "已关闭", variant: "secondary" },
  awaiting_check: { label: "等待校验", variant: "info" },
  image_review: { label: "镜像更新", variant: "info" },
  APPROVED: { label: "已批准", variant: "success" },
  CHANGES_REQUESTED: { label: "要求修改", variant: "warning" },
  COMMENTED: { label: "已评论", variant: "secondary" },
  DISMISSED: { label: "已撤销", variant: "secondary" },
};

function Status({ value, prefix = "" }: { value: string; prefix?: string }) {
  const presentation = status[value];
  return (
    <Badge variant={presentation?.variant ?? "secondary"}>
      {prefix}
      {presentation?.label ?? value}
    </Badge>
  );
}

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
                <p className="mt-2 wrap-anywhere whitespace-pre-wrap text-xs text-muted-foreground">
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
      <h1 className="text-3xl font-semibold tracking-tight">变更审阅</h1>
      <Issue error={list.error || detail.error || action.error || rollback.error} />
      {detail.isFetching && !detail.data && number !== undefined && (
        <Spinner aria-label="正在读取变更" />
      )}
      {detail.data ? (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{detail.data.title}</CardTitle>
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
                            <span className="font-mono text-xs text-muted-foreground">
                              {review.revision.slice(0, 7)}
                            </span>
                          )}
                          <time dateTime={review.submittedAt} className="text-xs text-muted-foreground">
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
                <h2 className="font-mono text-xs">{file.filename}</h2>
                <pre className="max-h-96 overflow-auto rounded-lg bg-muted p-3 text-xs">
                  {file.patch}
                </pre>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent>
            {list.isPending ? (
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
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => onSelect(pull.number)}>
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
  const [selected, select] = useState<number>();
  const popup = useRef<HTMLDivElement>(null);
  const runs = useQuery({
    queryKey: ["deployments"],
    queryFn: () => api<{ runs: Run[] }>("deployments"),
    refetchInterval: 10000,
  });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="text-3xl font-semibold tracking-tight">部署记录</h1>
      <Issue error={runs.error} />
      <Dialog>
        <Card>
          <CardHeader>
            <CardTitle>GitHub Actions</CardTitle>
          </CardHeader>
          <CardContent>
            {runs.isPending ? (
              <Spinner aria-label="正在读取部署记录" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>部署内容</TableHead>
                    <TableHead>版本</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>开始时间</TableHead>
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
                      <TableCell>
                        <DialogTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-auto max-w-sm flex-col items-start gap-1 py-2 text-left whitespace-normal"
                            />
                          }
                          onClick={() => select(run.id)}
                        >
                          <span className="wrap-anywhere">{run.source.title}</span>
                          <span className="text-xs text-muted-foreground">
                            {run.source.pull && <span>PR #{run.source.pull} · </span>}
                            {run.source.manual && <span>手动发布 · </span>}
                            #{run.id}
                          </span>
                        </DialogTrigger>
                      </TableCell>
                      <TableCell className="font-mono">{run.revision.slice(0, 7)}</TableCell>
                      <TableCell>
                        <Status value={run.conclusion ?? run.status} />
                      </TableCell>
                      <TableCell>{new Date(run.createdAt).toLocaleString("zh-CN")}</TableCell>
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
              onDispatch={(next) => select((current) => current === selected ? next : current)}
            />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

interface RunDetail {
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
  const cleanup = useMutation({
    mutationFn: (host: string) => api("hosts/" + host + "/cleanup-legacy", { run: id }),
  });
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
  const log = useQuery({
    queryKey: ["deployments", id, job],
    queryFn: () => api<{ log: string }>("deployments/" + id + "/log/" + job),
    enabled: job !== undefined,
  });
  const source = run.data?.source;
  const consolePull = source?.consoleChange ? source.pull : undefined;
  return (
    <div
      role="region"
      aria-label="运行结果"
      tabIndex={0}
      className="flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain [&>*]:shrink-0"
    >
      <Issue error={run.error || log.error || cleanup.error || retry.error} />
      {run.isPending && <Spinner aria-label="正在读取发布结果" />}
      {run.data && source && (
        <div className="flex flex-col items-start gap-2">
          <p className="wrap-anywhere font-medium">{source.title}</p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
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
      {Boolean(run.data?.results.length) && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>主机</TableHead>
              <TableHead>本次版本</TableHead>
              <TableHead>结果</TableHead>
              <TableHead>最近验证</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {run.data?.results.map((result) => (
              <TableRow key={result.host}>
                <TableCell>{result.host}</TableCell>
                <TableCell className="font-mono">{result.revision.slice(0, 7)}</TableCell>
                <TableCell>
                  <Status value={result.state} />
                  {result.environmentFiles.length > 0 && (
                    <ul className="mt-2 space-y-1 font-mono text-xs text-muted-foreground">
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
                <TableCell>
                  {run.data.status === "completed" &&
                    result.state !== "verified" &&
                    revision === result.revision && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={retry.isPending}
                        onClick={() => retry.mutate({ host: result.host, revision: result.revision })}
                      >
                        重试部署
                      </Button>
                    )}
                  {result.managed && result.state === "verified" && (
                    <AlertDialog>
                      <AlertDialogTrigger
                        render={
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={
                              cleanup.isPending ||
                              (cleanup.isSuccess && cleanup.variables === result.host)
                            }
                          />
                        }
                      >
                        {cleanup.isSuccess && cleanup.variables === result.host
                          ? "旧条目已清理"
                          : "清理旧条目"}
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>清理 {result.host} 的旧条目？</AlertDialogTitle>
                          <AlertDialogDescription>
                            删除此主机在仓库级别的四个旧 Actions 条目。后续发布使用 production
                            中的新凭据。
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>取消</AlertDialogCancel>
                          <AlertDialogAction onClick={() => cleanup.mutate(result.host)}>
                            清理
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </TableCell>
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
            disabled={entry.status !== "completed"}
            onClick={() => selectJob(entry.id)}
          >
            {entry.name} 日志
          </Button>
        ))}
      </div>
      {job !== undefined &&
        (log.data ? (
          <pre className="max-h-96 overflow-auto rounded-lg bg-muted p-3 text-xs">
            {log.data.log}
          </pre>
        ) : (
          log.isPending && <Spinner aria-label="正在读取日志" />
        ))}
    </div>
  );
}
