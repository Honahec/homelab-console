import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { TraceWaterfall } from "@/components/ui/trace-waterfall";
import type { OperationTrace, TraceSpan } from "../shared/operation-log";

function duration(ms: number) {
  return ms >= 1000 ? Number((ms / 1000).toFixed(2)) + " s" : Number(ms.toFixed(2)) + " ms";
}

function title(span: TraceSpan) {
  return span.destination ? (span.method ?? span.name) + " " + span.destination : span.name;
}

export function TraceViewer({ trace }: { trace: OperationTrace }) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<string>();
  const spans = trace.spans;
  const timed = spans.filter((span) => span.startMs !== undefined);
  const start = Math.min(...timed.map((span) => span.startMs!));
  const end = Math.max(...timed.map((span) => span.startMs! + (span.durationMs ?? 0)));
  const range = timed.length ? end - start : 0;
  const depth = new Map<string, number>();
  for (const span of spans) depth.set(span.id, (depth.get(span.parentId ?? "") ?? -1) + 1);
  const needle = search.trim().toLowerCase();
  const visible = spans.filter((span) =>
    [title(span), span.id, span.httpStatus, span.name].join(" ").toLowerCase().includes(needle),
  );
  const selected = visible.find((span) => span.id === selection) ?? visible[0];
  const rows = selected
    ? [
        [t("operations.endpoint"), selected.destination],
        [t("operations.httpStatus"), selected.httpStatus],
        [
          t("operations.duration"),
          selected.durationMs === undefined ? undefined : duration(selected.durationMs),
        ],
        [
          t("operations.started"),
          selected.startMs === undefined
            ? undefined
            : new Date(selected.startMs).toLocaleString(i18n.language, {
                hour12: false,
                fractionalSecondDigits: 3,
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              }),
        ],
        [t("operations.service"), selected.service],
        ["Span", selected.name],
        ["Span ID", selected.id],
        [t("operations.parentSpan"), selected.parentId],
        ...Object.entries(selected.attributes ?? {}),
      ]
    : [];
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <Input
        type="search"
        aria-label={t("operations.findSpan")}
        placeholder={t("operations.findSpan")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {selected ? (
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
          <TraceWaterfall
            spans={visible.map((span) => ({
              id: span.id,
              name: title(span),
              start: span.startMs === undefined ? undefined : span.startMs - start,
              duration: span.durationMs,
              depth: depth.get(span.id) ?? 0,
              failure:
                (span.httpStatus ?? 0) >= 400
                  ? "HTTP " + span.httpStatus
                  : span.status === "error"
                    ? t("operations.requestFailed")
                    : undefined,
            }))}
            total={range}
            selectedId={selected.id}
            onSelect={setSelection}
            formatDuration={duration}
          />
          <section
            aria-label={t("operations.spanDetails")}
            className="min-w-0 self-start rounded-lg border"
          >
            <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
              <h3 className="text-sm font-medium">{t("operations.spanDetails")}</h3>
              {selected.httpStatus ? (
                <Badge variant={selected.httpStatus >= 400 ? "destructive" : "secondary"}>
                  HTTP {selected.httpStatus}
                </Badge>
              ) : (
                selected.status === "error" && (
                  <Badge variant="destructive">{t("operations.requestFailed")}</Badge>
                )
              )}
            </header>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 p-3 text-xs">
              {rows
                .filter(([, value]) => value !== undefined)
                .map(([label, value]) => (
                  <Fragment key={label}>
                    <dt className="max-w-36 wrap-anywhere text-muted-foreground">{label}</dt>
                    <dd className="wrap-anywhere font-mono">{value}</dd>
                  </Fragment>
                ))}
            </dl>
          </section>
        </div>
      ) : (
        <p role="status">{t("operations.noMatch")}</p>
      )}
    </div>
  );
}
