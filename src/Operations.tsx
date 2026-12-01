import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { api, projectId } from "./lib/api";
import type { OperationPage, OperationTrace } from "../shared/operation-log";
import { navigate } from "./lib/navigation";
import { Issue } from "./Controls";

export function Operations() {
  const { t, i18n } = useTranslation();
  const [failed, setFailed] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1);
  const query = useQuery({
    queryKey: ["operations", projectId, failed, before],
    queryFn: () =>
      api<OperationPage>(
        "operations?failed=" +
          Number(failed) +
          (before ? "&before=" + encodeURIComponent(before) : ""),
      ),
  });
  const page = query.data;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight">
        {t("operations.title")}
      </h1>
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>{t("operations.recent")}</CardTitle>
          <div className="flex items-center gap-2">
            <Switch
              id="failures"
              checked={failed}
              onCheckedChange={(checked) => {
                setFailed(checked);
                setCursors([]);
              }}
            />
            <Label htmlFor="failures">{t("operations.failedOnly")}</Label>
            <Button
              variant="outline"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {t("operations.refresh")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-3">
          <Issue error={query.error} />
          {query.isPending && <Spinner aria-label={t("operations.loading")} />}
          {page && !page.entries.length && (
            <p>{t(failed ? "operations.noFailures" : "operations.empty")}</p>
          )}
          {page && page.entries.length > 0 && (
            <ul className="divide-y">
              {page.entries.map((entry) => {
                const action = entry.method + " " + entry.route.replace("/api/", "");
                return (
                  <li key={entry.requestId} className="flex flex-col gap-1.5 py-3 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {t("operationNames." + action, {
                          defaultValue: action,
                          nsSeparator: false,
                        })}
                      </span>
                      {entry.status >= 400 && (
                        <Badge variant="destructive">{t("operations.requestFailed")}</Badge>
                      )}
                      {entry.diagnosis && (
                        <Badge variant="destructive">{t("operations.failedRun")}</Badge>
                      )}
                      {entry.target && <span>{entry.target}</span>}
                      {entry.pull && <span>PR #{entry.pull}</span>}
                      {entry.run &&
                        (entry.route.startsWith("/api/deployments") ? (
                          <Button
                            size="sm"
                            variant="link"
                            onClick={() =>
                              navigate({
                                page: "deployments",
                                run: entry.run,
                                pull: undefined,
                                historyPage: undefined,
                              })
                            }
                          >
                            {t("operations.run", { id: entry.run })}
                          </Button>
                        ) : (
                          <span>{t("operations.run", { id: entry.run })}</span>
                        ))}
                    </div>
                    {entry.diagnosis && (
                      <p className="text-sm">{t("diagnosis." + entry.diagnosis)}</p>
                    )}
                    {entry.code && (
                      <p className="wrap-anywhere text-sm">
                        {t("errors." + entry.code, {
                          permissions: entry.permissions,
                          ...entry.values,
                          defaultValue: entry.code,
                        })}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                      <time dateTime={entry.time}>
                        {new Date(entry.time).toLocaleString(i18n.language)}
                      </time>
                      <span>{entry.actor}</span>
                    </div>
                    <details className="text-sm">
                      <summary className="w-fit cursor-pointer">{t("operations.details")}</summary>
                      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
                        <dt className="text-muted-foreground">{t("operations.endpoint")}</dt>
                        <dd className="wrap-anywhere font-mono">
                          {entry.method} {entry.route}
                        </dd>
                        <dt className="text-muted-foreground">{t("operations.httpStatus")}</dt>
                        <dd>{entry.status}</dd>
                        <dt className="text-muted-foreground">{t("operations.duration")}</dt>
                        <dd>{entry.durationMs} ms</dd>
                        <dt className="text-muted-foreground">{t("operations.requestId")}</dt>
                        <dd className="wrap-anywhere font-mono">{entry.requestId}</dd>
                      </dl>
                      <RequestTrace requestId={entry.requestId} />
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
          {(before || page?.next) && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!before}
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                {t("activity.previousPage")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!page?.next}
                onClick={() => page?.next && setCursors([...cursors, page.next])}
              >
                {t("activity.nextPage")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RequestTrace({ requestId }: { requestId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["operation-trace", projectId, requestId],
    queryFn: () => api<OperationTrace>("operations/" + encodeURIComponent(requestId) + "/trace"),
    enabled: open,
    retry: false,
  });
  return (
    <details className="mt-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="w-fit cursor-pointer">{t("operations.trace")}</summary>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {query.isFetching && <Spinner aria-label={t("operations.loadingTrace")} />}
          <Issue error={query.error} />
          {query.data?.traceId && (
            <p className="break-all font-mono">Trace ID {query.data.traceId}</p>
          )}
          {query.data?.spans.length === 0 && <p>{t("operations.noTrace")}</p>}
          {Boolean(query.data?.spans.length) && (
            <ul className="divide-y">
              {query.data?.spans.map((span) => (
                <li key={span.id} className="flex flex-wrap items-center gap-x-3 py-1">
                  <span className="break-all font-mono">{span.name}</span>
                  {span.durationMs !== undefined && <span>{span.durationMs} ms</span>}
                  {span.status === "error" && (
                    <Badge variant="destructive">{t("operations.requestFailed")}</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
          {query.data?.truncated && <p>{t("operations.partialTrace")}</p>}
          {(query.isError || query.data?.spans.length === 0) && (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {t("operations.refresh")}
            </Button>
          )}
        </div>
      )}
    </details>
  );
}
