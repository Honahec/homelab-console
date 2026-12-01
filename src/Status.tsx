import { useTranslation } from "react-i18next";
import type { ComponentProps } from "react";
import { Badge } from "@/components/ui/badge";

function useStatuses() {
  const { t } = useTranslation();
const status: Record<string, { label: string; variant: ComponentProps<typeof Badge>["variant"] }> =
  {
    success: { label: t("status.success"), variant: "success" },
    failure: { label: t("status.failed"), variant: "destructive" },
    timed_out: { label: t("status.timedOut"), variant: "destructive" },
    startup_failure: { label: t("status.startupFailed"), variant: "destructive" },
    cancelled: { label: t("status.cancelled"), variant: "secondary" },
    skipped: { label: t("status.skipped"), variant: "secondary" },
    neutral: { label: t("status.neutral"), variant: "secondary" },
    superseded: { label: t("status.superseded"), variant: "secondary" },
    stale: { label: t("status.stale"), variant: "secondary" },
    completed: { label: t("status.conclusionUnavailable"), variant: "secondary" },
    in_progress: { label: t("status.inProgress"), variant: "info" },
    queued: { label: t("status.queued"), variant: "info" },
    requested: { label: t("status.requested"), variant: "info" },
    pending: { label: t("status.pending"), variant: "info" },
    waiting: { label: t("status.waiting"), variant: "warning" },
    action_required: { label: t("status.actionRequired"), variant: "warning" },
    verified: { label: t("status.hostVerified"), variant: "success" },
    missing_env: { label: t("status.waitingForEnvironmentVariables"), variant: "warning" },
    failed: { label: t("status.failed"), variant: "destructive" },
    merged: { label: t("status.merged"), variant: "success" },
    open: { label: t("status.awaitingReview"), variant: "warning" },
    draft: { label: t("status.draft"), variant: "secondary" },
    closed: { label: t("status.closed"), variant: "secondary" },
    awaiting_check: { label: t("status.awaitingValidation"), variant: "info" },
    image_review: { label: t("status.imageUpdate"), variant: "info" },
    APPROVED: { label: t("status.approved"), variant: "success" },
    CHANGES_REQUESTED: { label: t("status.changesRequested"), variant: "warning" },
    COMMENTED: { label: t("status.commented"), variant: "secondary" },
    DISMISSED: { label: t("status.dismissed"), variant: "secondary" },
  };

return status;
}

export function Status({ value, prefix = "" }: { value: string; prefix?: string }) {
  const presentation = useStatuses()[value];
  return (
    <Badge className="h-auto text-sm/5" variant={presentation?.variant ?? "secondary"}>
      {prefix}
      {presentation?.label ?? value}
    </Badge>
  );
}
