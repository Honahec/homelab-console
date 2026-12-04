import { useTranslation } from "react-i18next";
import { navigate, positiveId, useLocationParams } from "./lib/navigation";
import {
  deploymentListKey,
  isRecentSubmission,
  reconcileDeploymentSubmissions,
  recordDeploymentSubmission,
  useDeploymentSubmissions,
  useDispatchDeployment,
  type DeploymentSubmission,
} from "./lib/deployments";
import { projectId, ApiError } from "./lib/api";
import { useEffect, useRef, useState } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CircleAlert } from "lucide-react";
import type { DeploymentLog, DeploymentOutcome } from "../shared/deployment-log";
import { DeploymentOutput } from "./DeploymentOutput";
import { Status } from "./Status";
import { Issue } from "./Controls";

function ChangeStatus({ change }: { change: Change }) {
  if (change.merged) return <Status value="merged" />;
  if (change.state === "closed") return <Status value="closed" />;
  return <Status value={change.draft ? "draft" : "open"} />;
}

function ImageReview({ body }: { body: string }) {
  const { t } = useTranslation();
  const [summary, ...services] = body.split("\n## ");
  if (services.length === 0) {
    return <p className="wrap-anywhere whitespace-pre-wrap">{body}</p>;
  }

  const links =
    /^https:\/\/github\.com\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+\/(releases(?:\/tag\/[a-zA-Z0-9.+-]+)?|compare\/[a-f0-9.]+)$/;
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
                    <a
                      href={line}
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-4"
                    >
                      {line.includes("/compare/")
                        ? t("activity.compareUpstreamCommits")
                        : t("activity.viewUpstreamReleaseNotes")}
                    </a>
                  ) : (
                    line
                  )}
                  {"\n"}
                </span>
              ))}
            </p>
            {inspection >= 0 && (
              <details className="rounded-md border px-3 py-2">
                <summary className="cursor-pointer font-medium">
                  {t("activity.imageVerificationDetails")}
                </summary>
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
  const { t, i18n } = useTranslation();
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
  const [selection, setSelection] = useState<Record<number, string>>({});
  const action = useMutation({
    mutationFn: (operation: "approve" | "cancel") =>
      api("changes/" + number + "/" + operation, { head: detail.data?.head }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["changes"] }),
  });
  const candidates = list.data?.changes.filter(change => change.state === "open" && !change.draft && !change.merged) ?? [];
  const selected = candidates.filter(change => selection[change.number] === change.head);
  const allSelected = selected.length > 0 && selected.length === candidates.length;
  const batch = useMutation({
    mutationFn: (changes: Change[]) => api<{ id: number }>("changes/queue",
      changes.map(({ number, head }) => ({ number, head }))),
    onSuccess: ({ id }) => {
      recordDeploymentSubmission(client, id);
      setSelection({});
      navigate({ page: "deployments", run: id, pull: undefined, historyPage: undefined });
    },
  });
  const rollback = useMutation({
    mutationFn: () => api<{ number: number }>("changes/" + number + "/rollback", { revision }),
    onSuccess: ({ number: reverted }) => onSelect(reverted),
  });
  const isOpen = detail.data?.state === "open" && !detail.data.merged;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight wrap-anywhere">
        {detail.data?.title ?? t("app.changes")}
      </h1>
      <Issue
        error={(number === undefined ? list.error : detail.error) || batch.error || action.error || rollback.error}
      />
      {detail.isFetching && !detail.data && number !== undefined && (
        <Spinner aria-label={t("activity.loadingChanges")} />
      )}
      {detail.data ? (
        <Card className="min-w-0">
          <CardHeader>
            <CardDescription className="flex flex-wrap gap-3 font-mono">
              <span>PR #{detail.data.number}</span>
              <span>{detail.data.head.slice(0, 7)}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <ChangeStatus change={detail.data} />
              {isOpen && (
                <Status
                  value={detail.data.check ?? "awaiting_check"}
                  prefix={detail.data.check ? t("activity.validation") : undefined}
                />
              )}
              {detail.data.merged && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!revision || rollback.isPending}
                  onClick={() => rollback.mutate()}
                >
                  {t("activity.createRollbackRequest")}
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
                      {t("activity.approve")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => batch.mutate([detail.data])}
                    disabled={detail.data.check !== "success" || action.isPending || batch.isPending}
                  >
                    {batch.isPending ? t("activity.mergingChanges") : t("activity.queueChange")}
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
                    {t("activity.cancelChange")}
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        {t("activity.cancelChangeNumber", { number })}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {t("activity.cancelDescription")}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    {action.variables === "cancel" && <Issue error={action.error} />}
                    <AlertDialogFooter>
                      <AlertDialogCancel>{t("activity.continueReview")}</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        disabled={action.isPending}
                        onClick={() => action.mutate("cancel")}
                      >
                        {action.isPending
                          ? t("activity.cancelling")
                          : t("activity.confirmCancellation")}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
            <section className="grid gap-2 border-t pt-3" aria-label={t("activity.reviewHistory")}>
              <h2 className="text-sm font-semibold">{t("activity.reviewHistory")}</h2>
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
                          <time
                            dateTime={review.submittedAt}
                            className="text-sm text-muted-foreground"
                          >
                            {new Date(review.submittedAt).toLocaleString(i18n.language)}
                          </time>
                        </div>
                        {imageReview ? (
                          <ImageReview body={review.body} />
                        ) : (
                          review.body && (
                            <p className="wrap-anywhere whitespace-pre-wrap">{review.body}</p>
                          )
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("activity.noReviewsYet")}</p>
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
          <Button variant="outline" onClick={() => onSelect(undefined)}>
            {t("activity.backToList")}
          </Button>
          {detail.isError && (
            <Button onClick={() => void detail.refetch()}>
              {t("activity.retryLoadingChanges")}
            </Button>
          )}
        </div>
      ) : (
        <Card>
          <CardContent>
            {list.isError && !list.data ? (
              <Button variant="outline" onClick={() => void list.refetch()}>
                {t("activity.retryLoadingChanges")}
              </Button>
            ) : list.isPending ? (
              <Spinner aria-label={t("activity.loadingChanges")} />
            ) : list.data?.changes.length ? (
              <>
                {selected.length > 0 && (
                  <div role="group" aria-label={t("activity.batchActions")} className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted px-4 py-3">
                    <span aria-live="polite">{t("activity.selectedChanges", { count: selected.length })}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="ghost" disabled={batch.isPending} onClick={() => setSelection({})}>
                        {t("activity.clearSelection")}
                      </Button>
                      <Button disabled={batch.isPending} onClick={() => batch.mutate([...selected].reverse())}>
                        {batch.isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
                        {batch.isPending ? t("activity.mergingChanges") : t("activity.mergeChanges", { count: selected.length })}
                      </Button>
                    </div>
                  </div>
                )}
                <Table>
                  <TableHeader>
                    <TableRow>
                      {candidates.length > 0 && (
                        <TableHead className="w-12">
                          <Checkbox
                            aria-label={t("activity.selectAllChanges")}
                            checked={allSelected}
                            indeterminate={!allSelected && selected.length > 0}
                            disabled={batch.isPending}
                            onCheckedChange={checked => setSelection(checked
                              ? Object.fromEntries(candidates.map(change => [change.number, change.head]))
                              : {})}
                          />
                        </TableHead>
                      )}
                      <TableHead>{t("activity.change")}</TableHead>
                      <TableHead>{t("activity.status")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.data.changes.map((pull) => (
                      <TableRow key={pull.number} data-state={selection[pull.number] === pull.head ? "selected" : undefined}>
                        {candidates.length > 0 && (
                          <TableCell>
                            {pull.state === "open" && !pull.draft && !pull.merged && (
                              <Checkbox
                                aria-label={t("activity.selectChange", { number: pull.number })}
                                checked={selection[pull.number] === pull.head}
                                disabled={batch.isPending}
                                onCheckedChange={checked => setSelection(previous => ({
                                  ...previous, [pull.number]: checked ? pull.head : "",
                                }))}
                              />
                            )}
                          </TableCell>
                        )}
                        <TableCell className="whitespace-normal">
                          <Button
                            variant="ghost"
                            className="h-auto max-w-full justify-start py-1.5 text-left text-base/6 wrap-anywhere whitespace-normal"
                            onClick={() => onSelect(pull.number)}
                          >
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
              </>
            ) : (
              <Empty><EmptyHeader><EmptyTitle>{t("activity.emptyChanges")}</EmptyTitle></EmptyHeader></Empty>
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
  const { t, i18n } = useTranslation();
  const params = useLocationParams();
  const selected = positiveId(params.get("run"));
  const page = positiveId(params.get("historyPage")) ?? 1;
  function goToPage(next: number) {
    navigate({ historyPage: next === 1 ? undefined : next });
  }
  function openRun(run: number) {
    navigate(
      { page: "deployments", run },
      {
        replace: selected !== undefined,
        state: {
          fromDeploymentList: selected === undefined || history.state?.fromDeploymentList === true,
        },
      },
    );
  }
  function closeRun() {
    if (history.state?.fromDeploymentList) history.back();
    else navigate({ page: "deployments", run: undefined }, { replace: true });
  }
  const popup = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const submissions = useDeploymentSubmissions();
  const runs = useQuery({
    queryKey: [...deploymentListKey, page],
    queryFn: () => api<{ runs: Run[]; hasNextPage: boolean }>(`deployments?page=${page}`),
    refetchInterval: () => page === 1 && submissions.some(isRecentSubmission) ? 5000 : 10000,
  });
  const historyPage = runs.data;
  useEffect(() => {
    if (historyPage) reconcileDeploymentSubmissions(client, historyPage.runs);
  }, [client, historyPage]);
  const historyRuns = historyPage?.runs ?? [];
  const listedIds = new Set(historyRuns.map((run) => run.id));
  const pending = page === 1 ? submissions.filter(({ id }) => !listedIds.has(id)) : [];
  const visibleRuns = [
    ...pending.map(({ id, submittedAt, target }): Omit<Run, "attempt"> => ({
      id,
      revision: target?.revision ?? "",
      status: "submitted",
      conclusion: null,
      createdAt: new Date(submittedAt).toISOString(),
      source: { manual: true, batch: !target, title: target ? t("activity.deployHost", { host: target.host }) : "" },
    })),
    ...historyRuns,
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight wrap-anywhere">
        {t("app.deployments")}
      </h1>
      <Issue error={runs.error} />
      <Dialog
        open={selected !== undefined}
        onOpenChange={(open) => {
          if (!open && selected !== undefined) closeRun();
        }}
      >
        <Card>
          {(page > 1 || runs.data?.hasNextPage) && (
            <CardHeader className="flex justify-end">

              <nav
                aria-label={t("activity.deploymentPagination")}
                className="flex items-center gap-2"
              >
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => goToPage(page - 1)}
                >
                  {t("activity.previousPage")}
                </Button>
                <span aria-live="polite" className="text-sm tabular-nums">
                  {t("activity.pageNumber", { page })}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!runs.data?.hasNextPage}
                  onClick={() => goToPage(page + 1)}
                >
                  {t("activity.nextPage")}
                </Button>
              </nav>
            </CardHeader>
          )}
          <CardContent className="@container flex flex-col gap-3">
            {runs.isError && !runs.data && (
              <Button className="self-start" variant="outline" onClick={() => void runs.refetch()}>
                {t("activity.retryLoadingDeployments")}
              </Button>
            )}
            {visibleRuns.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("activity.deployment")}</TableHead>
                    <TableHead className="hidden @2xl:table-cell">
                      {t("activity.revision")}
                    </TableHead>
                    <TableHead>{t("activity.status")}</TableHead>
                    <TableHead className="hidden @2xl:table-cell">
                      {t("activity.created")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRuns.map((run) => (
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
                          <span className="wrap-anywhere">{run.source.batch ? t("activity.batchTitle") : run.source.title}</span>
                          <span className="flex flex-wrap gap-x-3 text-sm font-normal text-muted-foreground">
                            <span>{t("operations.run", { id: run.id })}</span>
                            {run.source.pull && <span>PR #{run.source.pull}</span>}
                            {run.source.manual && !run.source.batch && <span>{t("activity.manualDeploymentDetail")}</span>}
                          </span>
                        </DialogTrigger>
                        <div className="flex flex-wrap gap-x-2 text-sm text-muted-foreground @2xl:hidden">
                          <span className="font-mono">{run.source.batch ? "—" : run.revision.slice(0, 7)}</span>
                          <time dateTime={run.createdAt}>
                            {new Date(run.createdAt).toLocaleString(i18n.language)}
                          </time>
                        </div>
                      </TableCell>
                      <TableCell className="hidden font-mono @2xl:table-cell">
                        {run.source.batch ? "—" : run.revision.slice(0, 7)}
                      </TableCell>
                      <TableCell>
                        <Status value={run.outcome ?? (run.conclusion === "success" ? "workflow_complete" : run.conclusion ?? run.status)} />
                      </TableCell>
                      <TableCell className="hidden @2xl:table-cell">
                        <time dateTime={run.createdAt}>
                          {new Date(run.createdAt).toLocaleString(i18n.language)}
                        </time>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : runs.isPending ? (
              <Spinner aria-label={t("activity.loadingDeployments")} />
            ) : runs.data && (
              <Empty><EmptyHeader><EmptyTitle>{t(page === 1 ? "activity.noDeploymentsYet" : "activity.emptyDeploymentPage")}</EmptyTitle></EmptyHeader></Empty>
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
              <DialogTitle>{t("activity.runSelected", { selected })}</DialogTitle>
              <DialogDescription className="sr-only">
                {t("activity.hostDeploymentResultsAndJobLogs")}
              </DialogDescription>
            </DialogHeader>
            <DeploymentDetail
              key={selected}
              id={selected}
              submission={submissions.find(({ id }) => id === selected)}
              revision={revision}
              onChange={onChange}
              onDispatch={(next) => {
                if (Number(new URLSearchParams(location.search).get("run")) === selected)
                  openRun(next);
              }}
            />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

interface RunDetail {
  attempt: number;
  conclusion: string | null;
  canCancel: boolean;
  reportError?: { code: string; values?: Record<string, string> };
  outcome?: DeploymentOutcome;
  status: string | null;
  revision: string;
  source: DeploymentSource;
  batchPhase?: "waitingChecks" | "validatingBatch" | "publishingBatch" | "deployingBatch";
  results: {
    host: string;
    revision: string;
    state: string;
    observedAt: string;
    environmentFiles: string[];
    previousRevision?: string;
    managed?: boolean;
  }[];
  preview?: DeploymentLog & { job: number };
  jobs: { id: number; url?: string; name: string; failedStep?: string; status: string; conclusion: string | null }[];
}

function DeploymentCancellation({
  id, run, showStatus,
}: {
  id: number;
  run: RunDetail;
  showStatus: boolean;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const mutationKey = ["cancel-deployment", projectId, id, run.attempt];
  const storageKey = "cancel-deployment:" + projectId + ":" + id;
  const cancel = useMutation({
    mutationKey,
    mutationFn: () => api("deployments/" + id + "/cancel", { attempt: run.attempt }),
    onSuccess: () => sessionStorage.setItem(storageKey, String(run.attempt)),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["deployments", id], exact: true });
    },
  });
  // Keep tracking the same request when the operator closes and reopens the detail.
  const request = useMutationState({
    filters: { mutationKey, exact: true },
    select: (mutation) => mutation.state,
  }).at(-1);
  const accepted = sessionStorage.getItem(storageKey) === String(run.attempt);
  const pending = cancel.isPending || request?.status === "pending" || accepted;
  const completed = run.status === "completed";
  useEffect(() => {
    if (accepted && completed) {
      void client.invalidateQueries({ queryKey: deploymentListKey });
    }
  }, [accepted, completed, client]);
  return (
    <>
      {(showStatus || run.canCancel) && (
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          {showStatus && run.status && <Status value={run.outcome ?? (run.conclusion === "success" ? "workflow_complete" : run.conclusion ?? run.status)} />}
          {run.canCancel && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              aria-busy={pending}
              onClick={() => cancel.mutate()}
            >
              {pending && <Spinner data-icon="inline-start" aria-hidden="true" />}
              {t(pending ? "activity.cancelling" : "activity.cancelDeployment")}
            </Button>
          )}
        </div>
      )}
      {accepted && completed && run.conclusion !== "cancelled" && (
        <p role="status" className="text-sm">{t("activity.finishedBeforeCancellation")}</p>
      )}
      <Issue error={request?.error} />
    </>
  );
}

function isRunPending(error: Error | null) {
  return !error || (error instanceof ApiError && error.key === "errors.runNotFound");
}

function DeploymentDetail({
  id,
  submission,
  revision,
  onDispatch,
  onChange,
}: {
  id: number;
  submission?: DeploymentSubmission;
  revision?: string;
  onDispatch: (id: number) => void;
  onChange: (pull: number) => void;
}) {
  const { t } = useTranslation();
  const [selectedJob, selectJob] = useState<number>();
  // Keep the confirmation in the open dialog if the list catches up before the detail.
  const [submitted] = useState(submission);
  const dispatchedHost = submitted ? submitted.target?.host : sessionStorage.getItem("deployment:" + projectId + ":" + id);
  const batchTask = submitted ? !submitted.target : sessionStorage.getItem("merge-task:" + projectId + ":" + id) === "queued";
  const client = useQueryClient();
  const retry = useDispatchDeployment(onDispatch);
  const run = useQuery({
    queryKey: ["deployments", id],
    queryFn: () => api<RunDetail>("deployments/" + id),
    refetchInterval: ({ state }) => {
      if (state.data?.status === "completed") return false;
      return submitted && !state.data && isRecentSubmission(submitted) && isRunPending(state.error)
        ? 2000 : 8000;
    },
  });
  const batchFinished = run.data?.source.batch && run.data.status === "completed";
  useEffect(() => {
    if (batchFinished) {
      void client.invalidateQueries({ queryKey: ["changes"] });
      void client.invalidateQueries({ queryKey: ["config"] });
    }
  }, [batchFinished, client]);
  const cleanupHosts =
    run.data?.status === "completed"
      ? run.data.results
          .filter((result) => result.managed && result.state === "verified")
          .map((result) => result.host)
          .sort()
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
    canRetry:
      run.data?.status === "completed" &&
      result.state !== "verified" &&
      result.state !== "superseded" &&
      revision === result.revision,
    legacyCount: entries.isSuccess && !entries.isFetching ? (entries.data[result.host] ?? 0) : 0,
  }));
  const showActions = rows.some(({ canRetry, legacyCount }) => canRetry || legacyCount > 0);
  const failedJobs = run.data?.jobs.filter(entry => entry.conclusion === "failure" || entry.conclusion === "timed_out") ?? [];
  const job = run.data?.jobs.find(entry => entry.id === selectedJob) ?? failedJobs[0];
  const preview = job && run.data?.preview?.job === job.id ? run.data.preview : undefined;
  const log = useQuery({
    queryKey: ["deployments", id, job?.id, "output"],
    queryFn: () => api<DeploymentLog>("deployments/" + id + "/log/" + job?.id + "?scope=step"),
    enabled: Boolean(job && !preview),
  });
  const output = preview ?? log.data;
  const showSubmission = (dispatchedHost || batchTask) && !run.data;
  const awaiting = showSubmission && isRunPending(run.error);
  const source = run.data?.source;
  const consolePull = source?.consoleChange ? source.pull : undefined;
  return (
    <div
      role="region"
      aria-label={t("activity.runResults")}
      tabIndex={0}
      className="flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain [&>*]:shrink-0"
    >
      {showSubmission && (
        <Alert role="status">
          {awaiting && <Spinner aria-hidden="true" />}
          <AlertTitle>{batchTask ? t("activity.batchQueued") : t("activity.dispatchPending", { dispatchedHost })}</AlertTitle>
          {awaiting && <AlertDescription>{t("activity.syncingDeployment")}</AlertDescription>}
        </Alert>
      )}
      <Issue error={(!awaiting && run.error) || log.error || retry.error} />
      {run.data?.reportError && <Issue error={t("errors." + run.data.reportError.code, run.data.reportError.values ?? {})} />}
      {run.isPending && !showSubmission && <Spinner aria-label={t("activity.loadingDeploymentResults")} />}
      {run.data?.outcome === "superseded" && <p role="status">{t("activity.supersededDescription")}</p>}
      {run.data && source && (
        <div className="flex flex-col items-start gap-2">
          <p className="wrap-anywhere text-base/6 font-medium">{source.batch ? t("activity.batchTitle") : source.title}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {consolePull ? (
              <Button variant="outline" size="sm" onClick={() => onChange(consolePull)}>
                {t("activity.viewChangeConsolepull", { consolePull })}
              </Button>
            ) : (
              source.pull && <span>PR #{source.pull}</span>
            )}
            {source.manual && !source.batch && (
              <Badge variant="secondary">{t("activity.manualDeploymentDetail")}</Badge>
            )}
            {(!source.batch || run.data.results.length > 0) && <span className="font-mono">{run.data.revision.slice(0, 7)}</span>}
          </div>
        </div>
      )}
      {run.data && (
        <DeploymentCancellation
          key={run.data.attempt}
          id={id}
          run={run.data}
          showStatus={rows.length !== 1 || run.data.outcome !== rows[0].result.state}
        />
      )}
      {run.data?.batchPhase && <p role="status" className="text-sm">{t("activity." + run.data.batchPhase)}</p>}
      {rows.length > 0 && (
        <div className="@container">
          <ul className="divide-y @3xl:hidden" aria-label={t("activity.hostResults")}>
            {rows.map(({ result, canRetry, legacyCount }) => (
              <li key={result.host} className="flex flex-col gap-3 py-4 first:pt-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="wrap-anywhere font-medium">{result.host}</h3>
                  <Status value={result.state} />
                </div>
                <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">
                  <dt>{t("activity.targetRevision")}</dt>
                  <dd className="font-mono">{result.revision.slice(0, 7)}</dd>
                  <dt>{t("activity.lastVerifiedRevision")}</dt>
                  <dd className="font-mono">{verifiedRevision(result)}</dd>
                </dl>
                <EnvironmentFiles files={result.environmentFiles} />
                <HostResultActions
                  retry={canRetry && (() => retry.mutate({ host: result.host, revision: result.revision }))}
                  retrying={retry.isPending}
                  host={result.host}
                  run={id}
                  legacyCount={legacyCount}
                  onCleaned={() => void entries.refetch()}
                />
              </li>
            ))}
          </ul>
          <div className="hidden @3xl:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("activity.host")}</TableHead>
                  <TableHead>{t("activity.targetRevision")}</TableHead>
                  <TableHead>{t("activity.result")}</TableHead>
                  <TableHead>{t("activity.lastVerifiedRevision")}</TableHead>
                  {showActions && <TableHead>{t("activity.actions")}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ result, canRetry, legacyCount }) => (
                  <TableRow key={result.host}>
                    <TableCell>{result.host}</TableCell>
                    <TableCell className="font-mono">{result.revision.slice(0, 7)}</TableCell>
                    <TableCell>
                      <Status value={result.state} />
                      <EnvironmentFiles files={result.environmentFiles} />
                    </TableCell>
                    <TableCell className="font-mono">{verifiedRevision(result)}</TableCell>
                    {showActions && (
                      <TableCell>
                        <HostResultActions
                          retry={canRetry && (() => retry.mutate({ host: result.host, revision: result.revision }))}
                          retrying={retry.isPending}
                          host={result.host}
                          run={id}
                          legacyCount={legacyCount}
                          onCleaned={() => void entries.refetch()}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
      {failedJobs.map(entry => (
        <div key={entry.id} className="grid gap-2 text-sm">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">{t("activity.jobFailed")}</dt>
            <dd className="wrap-anywhere">{entry.name}</dd>
            {entry.failedStep && <>
              <dt className="text-muted-foreground">{t("activity.failedStep")}</dt>
              <dd className="wrap-anywhere">{entry.failedStep}</dd>
            </>}
          </dl>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {run.data?.jobs.map((entry) => (
          <Button
            key={entry.id}
            variant={job?.id === entry.id ? "secondary" : "outline"}
            size="sm"
            className="h-auto max-w-full py-1 text-left wrap-anywhere whitespace-normal"
            aria-pressed={job?.id === entry.id}
            disabled={entry.status !== "completed"}
            onClick={() => selectJob(entry.id)}
          >
            {t("activity.nameLogs", { name: entry.name })}
          </Button>
        ))}
      </div>
      {job && <>
        {(job.conclusion === "timed_out" || output?.reason) && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{t("diagnosis." + (output?.reason ?? "deploymentTimeout"))}</AlertTitle>
            {output?.evidence && <AlertDescription>
              <code className="wrap-anywhere">{output.evidence}</code>
            </AlertDescription>}
          </Alert>
        )}
        {output ? <DeploymentOutput key={job.id} output={output} /> : log.isPending && <Spinner aria-label={t("activity.loadingLogs")} />}
        {job.url && <a href={job.url} target="_blank" rel="noreferrer" className="w-fit text-sm underline underline-offset-4">{t("activity.githubJob", { name: job.name })}</a>}
      </>}
      {entries.isError && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          {entries.error instanceof ApiError && entries.error.key === "errors.githubPermissions"
            ? <Issue error={entries.error} />
            : entries.error instanceof ApiError && entries.error.status === 403
            ? t("activity.legacyPermissions")
            : t("activity.legacyUnavailable")}
          <Button variant="outline" size="sm" onClick={() => void entries.refetch()}>
            {t("activity.checkAgain")}
          </Button>
        </div>
      )}
    </div>
  );
}

function verifiedRevision(result: RunDetail["results"][number]) {
  return (result.state === "verified" ? result.revision : result.previousRevision)?.slice(0, 7) ?? "—";
}

function EnvironmentFiles({ files }: { files: string[] }) {
  return files.length > 0 && (
    <ul className="flex flex-col gap-1 font-mono text-sm @3xl:mt-2">
      {files.map(file => <li key={file} className="wrap-anywhere">{file}</li>)}
    </ul>
  );
}

function HostResultActions({
  retry, retrying, host, run, legacyCount, onCleaned,
}: {
  retry: false | (() => void);
  retrying: boolean;
  host: string;
  run: number;
  legacyCount: number;
  onCleaned: () => void;
}) {
  const { t } = useTranslation();
  if (!retry && !legacyCount) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {retry && (
        <Button size="sm" variant="outline" disabled={retrying} onClick={retry}>
          {t("activity.retryDeployment")}
        </Button>
      )}
      {legacyCount > 0 && <LegacyCleanupDialog host={host} run={run} count={legacyCount} onCleaned={onCleaned} />}
    </div>
  );
}

function LegacyCleanupDialog({
  host,
  run,
  count,
  onCleaned,
}: {
  host: string;
  run: number;
  count: number;
  onCleaned: () => void;
}) {
  const { t } = useTranslation();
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
        {t("activity.cleanUpLegacyEntriesCount", { count })}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("activity.cleanUpLegacyEntriesForHost", { host })}</AlertDialogTitle>
          <AlertDialogDescription>{t("activity.cleanupDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <Issue error={cleanup.error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cleanup.isPending}>{t("activity.cancel")}</AlertDialogCancel>
          <AlertDialogAction disabled={cleanup.isPending} onClick={() => cleanup.mutate()}>
            {cleanup.isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
            {cleanup.isPending ? t("activity.cleaningUp") : t("activity.cleanUp")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
