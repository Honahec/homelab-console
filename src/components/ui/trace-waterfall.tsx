// Adapted from @minidev/trace-waterfall (MIT).
// https://ui.minidev.pro/docs/trace-waterfall
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

type TraceSpan = {
  id: string;
  name: string;
  /** Offset from the start of the trace in milliseconds. */
  start?: number;
  duration?: number;
  depth: number;
  failure?: string;
};

type TraceWaterfallProps = {
  spans: TraceSpan[];
  /** Duration of the full trace, including rows hidden by search. */
  total: number;
  selectedId: string;
  onSelect: (id: string) => void;
  formatDuration: (ms: number) => string;
};

const columns =
  "grid grid-cols-[minmax(0,5fr)_minmax(0,3fr)_3.75rem] items-center gap-2 px-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4.25rem]";

export function TraceWaterfall({
  spans,
  total,
  selectedId,
  onSelect,
  formatDuration,
}: TraceWaterfallProps) {
  const { t } = useTranslation();
  return (
    <section
      data-slot="trace-waterfall"
      className="max-h-[54dvh] min-w-0 self-start overflow-auto rounded-lg border"
    >
      <div
        className={cn(
          columns,
          "sticky top-0 z-10 border-b bg-muted py-2 text-sm text-muted-foreground",
        )}
      >
        <span>{t("operations.spanRequest")}</span>
        <div className="flex justify-between gap-1 whitespace-nowrap tabular-nums">
          {total > 0 &&
            [0, 0.5, 1].map((fraction) => (
              <span key={fraction} className={fraction === 0.5 ? "hidden sm:inline" : undefined}>
                {formatDuration(fraction * total)}
              </span>
            ))}
        </div>
        <span className="text-right">{t("operations.duration")}</span>
      </div>
      <ul aria-label={t("operations.spanRequest")} className="divide-y">
        {spans.map((span) => (
          <li key={span.id}>
            <button
              type="button"
              aria-pressed={span.id === selectedId}
              onClick={() => onSelect(span.id)}
              className={cn(
                columns,
                "w-full py-2.5 text-left text-sm hover:bg-muted/50 aria-pressed:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2",
              )}
            >
              <span style={{ paddingInlineStart: Math.min(span.depth, 4) * 10 }}>
                <span className="block wrap-anywhere font-mono">{span.name}</span>
                {span.failure && <span className="block text-destructive">{span.failure}</span>}
              </span>
              <span aria-hidden="true" className="relative h-4 overflow-hidden rounded-sm bg-muted">
                {span.start !== undefined && span.duration !== undefined && total > 0 && (
                  <span
                    data-slot="trace-waterfall-bar"
                    className={cn(
                      "absolute inset-y-0.5 rounded-sm",
                      span.failure ? "bg-destructive/55" : "bg-info/55",
                    )}
                    style={{
                      left: (span.start / total) * 100 + "%",
                      width: "max(2px, " + (span.duration / total) * 100 + "%)",
                    }}
                  />
                )}
              </span>
              <span className="text-right tabular-nums">
                {span.duration === undefined ? "—" : formatDuration(span.duration)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
