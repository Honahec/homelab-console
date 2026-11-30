import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { version } from "../package.json";
import { Issue } from "./Controls";

type Status = { state: "current" | "required" | "open"; pull: string | null };

export function PrivateDeploymentUpdate({ project }: { project: string }) {
  const key = ["private-deployment-status", project];
  const client = useQueryClient();
  const status = useQuery({
    queryKey: key,
    queryFn: () => api<Status>("project/starter-update", undefined, project),
    refetchInterval: (query) => query.state.data?.state === "open" ? 30_000 : false,
  });
  const create = useMutation({
    mutationFn: () => api<{ pull: string | null }>("project/starter-update", {
      tag: "v" + version, acknowledgeBreaking: false,
    }, project),
    onSuccess: ({ pull }) => {
      client.setQueryData<Status>(key, { state: pull ? "open" : "current", pull });
      void client.invalidateQueries({ queryKey: key });
    },
  });
  if (status.error) return <Issue error={status.error} />;
  if (!status.data || status.data.state === "current") return null;
  const pull = status.data.pull;
  return (
    <Alert>
      <AlertTitle>私库部署文件需要更新</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-2">
        {pull ? (
          <a className="underline" href={pull} target="_blank" rel="noreferrer">查看迁移 PR ↗</a>
        ) : (
          <Button size="sm" variant="outline" disabled={create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "正在创建…" : "创建迁移 PR"}
          </Button>
        )}
        <Issue error={create.error} />
      </AlertDescription>
    </Alert>
  );
}
