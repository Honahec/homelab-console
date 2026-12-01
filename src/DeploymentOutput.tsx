import { useState } from "react";
import { useTranslation } from "react-i18next";
import { logLine, type DeploymentLog } from "../shared/deployment-log";

export function DeploymentOutput({ output }: { output: DeploymentLog }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(!output.reason);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="min-w-0 rounded-md border px-3 py-2"
    >
      <summary className="w-fit cursor-pointer text-sm font-medium">
        {t(output.stepOnly ? "activity.stepOutput" : "activity.jobOutput")}
      </summary>
      {open && (
        <>
          {output.truncated && (
            <p className="pt-2 text-sm text-muted-foreground">{t("activity.logTail")}</p>
          )}
          <pre
            tabIndex={0}
            aria-label={t("activity.jobOutput")}
            className="mt-2 max-h-72 overflow-auto rounded bg-muted p-3 font-mono text-xs/5 whitespace-pre-wrap wrap-anywhere"
          >
            {output.log
              ? output.log
                  .trimEnd()
                  .split(/\r?\n/)
                  .map((raw, index) => {
                    const { kind, timestamp, text } = logLine(raw);
                    if (kind === "endgroup") return null;
                    const error =
                      kind === "error" || (output.evidence && text.startsWith(output.evidence));
                    const color = error
                      ? "text-destructive font-semibold"
                      : kind === "warning"
                        ? "text-warning"
                        : kind === "group"
                          ? "text-info font-medium"
                          : undefined;
                    return (
                      <span key={index}>
                        {timestamp && (
                          <span className="text-muted-foreground">{timestamp.slice(11, 19)} </span>
                        )}
                        <span className={color}>
                          {error
                            ? t("activity.errorPrefix") + " "
                            : kind === "warning"
                              ? t("activity.warningPrefix") + " "
                              : ""}
                          {text}
                        </span>
                        {"\n"}
                      </span>
                    );
                  })
              : t("activity.emptyLog")}
          </pre>
        </>
      )}
    </details>
  );
}
