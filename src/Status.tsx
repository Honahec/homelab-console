import type { ComponentProps } from "react";
import { Badge } from "@/components/ui/badge";

const status: Record<string, { label: string; variant: ComponentProps<typeof Badge>["variant"] }> =
  {
    success: { label: "成功", variant: "success" },
    failure: { label: "失败", variant: "destructive" },
    timed_out: { label: "超时", variant: "destructive" },
    startup_failure: { label: "启动失败", variant: "destructive" },
    cancelled: { label: "已取消", variant: "secondary" },
    skipped: { label: "已跳过", variant: "secondary" },
    neutral: { label: "中性", variant: "secondary" },
    superseded: { label: "已被新版取代", variant: "secondary" },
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

export function Status({ value, prefix = "" }: { value: string; prefix?: string }) {
  const presentation = status[value];
  return (
    <Badge className="h-auto text-sm/5" variant={presentation?.variant ?? "secondary"}>
      {prefix}
      {presentation?.label ?? value}
    </Badge>
  );
}
