import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldError } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";

export function ResolveLatestImage({
  source,
  onResolved,
}: {
  source: string;
  onResolved: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const applySource = useEffectEvent(onResolved);

  useEffect(() => {
    let active = true;
    api<{ source: string }>("images/resolve?source=" + encodeURIComponent(source)).then(
      (result) => {
        if (active) applySource(result.source);
      },
      (reason: unknown) => {
        if (active)
          setError(
            reason instanceof ApiError && reason.key
              ? reason.key
              : "errors.imageRegistryUnavailable",
          );
      },
    );
    return () => {
      active = false;
    };
  }, [source, attempt]);

  if (!error)
    return <FieldDescription role="status">{t("workspace.resolvingImage")}</FieldDescription>;
  return (
    <div>
      <FieldError>{t(error)}</FieldError>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setError("");
          setAttempt(attempt + 1);
        }}
      >
        {t("workspace.retryImage")}
      </Button>
    </div>
  );
}
