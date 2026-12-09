import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldError } from "@/components/ui/field";
import { api } from "@/lib/api";
import { MessageError } from "@/i18n/message-error";

export function ResolveLatestImage({
  id,
  source,
  onResolved,
}: {
  id: string;
  source: string;
  onResolved: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<MessageError>();
  const [waitingForActions, setWaitingForActions] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const applySource = useEffectEvent(onResolved);

  useEffect(() => {
    let active = true;
    let timer: number;

    function fail(reason: unknown) {
      if (active)
        setError(reason instanceof MessageError && reason.key
          ? reason : new MessageError("errors.imageRegistryUnavailable"));
    }

    async function poll(path: string, deadline: number) {
      const { source: pinned } = await api<{ source: string | null }>(path);
      if (!active) return;
      if (pinned) applySource(pinned);
      else if (Date.now() >= deadline) throw new MessageError("errors.imageLookupTimedOut");
      else timer = window.setTimeout(() => void poll(path, deadline).catch(fail), 5000);
    }

    async function lookup() {
      const result = await api<{ source: string } | { id: number }>("images/resolve", { source });
      if (!active) return;
      if ("source" in result) {
        applySource(result.source);
      } else {
        setWaitingForActions(true);
        const path = "images/resolve/" + result.id + "?source=" + encodeURIComponent(source);
        await poll(path, Date.now() + 180_000);
      }
    }

    // Coalesce the setup and cleanup cycle before starting a workflow in Strict Mode.
    timer = window.setTimeout(() => void lookup().catch(fail), 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [source, attempt]);

  if (!error)
    return (
      <FieldDescription id={id} role="status">
        {t(waitingForActions ? "workspace.resolvingImageWithActions" : "workspace.resolvingImage")}
      </FieldDescription>
    );
  return (
    <div className="flex flex-col items-start gap-1">
      <FieldError id={id}>{t(error.key, error.values ?? {})}</FieldError>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setError(undefined);
          setWaitingForActions(false);
          setAttempt((current) => current + 1);
        }}
      >
        {t("workspace.retryImage")}
      </Button>
    </div>
  );
}
