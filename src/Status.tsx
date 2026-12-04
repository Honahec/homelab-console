import { useTranslation } from "react-i18next";
import type { ComponentProps } from "react";
import { Badge } from "@/components/ui/badge";

const status: Record<string, { label: string; variant: ComponentProps<typeof Badge>["variant"] }> =
  {
    success: { label: "status.success", variant: "success" },
    failure: { label: "status.failed", variant: "destructive" },
    timed_out: { label: "status.timedOut", variant: "destructive" },
    startup_failure: { label: "status.startupFailed", variant: "destructive" },
    cancelled: { label: "status.cancelled", variant: "secondary" },
    skipped: { label: "status.skipped", variant: "secondary" },
    neutral: { label: "status.neutral", variant: "secondary" },
    superseded: { label: "status.superseded", variant: "secondary" },
    stale: { label: "status.stale", variant: "secondary" },
    completed: { label: "status.conclusionUnavailable", variant: "secondary" },
    in_progress: { label: "status.inProgress", variant: "info" },
    submitted: { label: "status.submitted", variant: "info" },
    queued: { label: "status.queued", variant: "info" },
    requested: { label: "status.requested", variant: "info" },
    pending: { label: "status.pending", variant: "info" },
    waiting: { label: "status.waiting", variant: "warning" },
    action_required: { label: "status.actionRequired", variant: "warning" },
    verified: { label: "status.hostVerified", variant: "success" },
    no_targets: { label: "status.noDeploymentTargets", variant: "secondary" },
    partial: { label: "status.partialDeployment", variant: "warning" },
    workflow_complete: { label: "status.workflowComplete", variant: "secondary" },
    missing_env: { label: "status.waitingForEnvironmentVariables", variant: "warning" },
    failed: { label: "status.failed", variant: "destructive" },
    merged: { label: "status.merged", variant: "success" },
    open: { label: "status.awaitingReview", variant: "warning" },
    draft: { label: "status.draft", variant: "secondary" },
    closed: { label: "status.closed", variant: "secondary" },
    awaiting_check: { label: "status.awaitingValidation", variant: "info" },
    image_review: { label: "status.imageUpdate", variant: "info" },
    APPROVED: { label: "status.approved", variant: "success" },
    CHANGES_REQUESTED: { label: "status.changesRequested", variant: "warning" },
    COMMENTED: { label: "status.commented", variant: "secondary" },
    DISMISSED: { label: "status.dismissed", variant: "secondary" },
  };

export function Status({ value, prefix = "" }: { value: string; prefix?: string }) {
  const { t } = useTranslation();
  const presentation = status[value];
  return (
    <Badge className="h-auto text-sm/5" variant={presentation?.variant ?? "secondary"}>
      {prefix && <span>{prefix}</span>}
      {presentation ? t(presentation.label) : value}
    </Badge>
  );
}
