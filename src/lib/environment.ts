import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { encryptEnvironment } from "@/lib/credentials";

interface OperationState {
  runs: { id: number; title: string; status: string; conclusion: string | null }[];
  ready: boolean;
  recipient?: string;
}

export function useHostOperations(hostId: string, enabled = true, runId?: number) {
  return useQuery({
    queryKey: ["host", hostId],
    enabled,
    queryFn: () => api<OperationState>("hosts/" + hostId),
    refetchInterval: (query) => {
      const runs = query.state.data?.runs;
      const current = runId === undefined ? runs?.[0] : runs?.find((run) => run.id === runId);
      return current?.status === "completed" ? false : 8000;
    },
  });
}

export function useEnvironmentWrite(hostId: string, revision: string, recipient?: string) {
  const client = useQueryClient();
  const write = useMutation({
    mutationFn: async (encrypted: Promise<string>) =>
      api<{ id: number }>("hosts/" + hostId + "/environment", {
        revision,
        payload: await encrypted,
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["host", hostId] }),
  });

  async function encrypt(form: HTMLFormElement, file: string, key: string) {
    const value = String(new FormData(form).get("value") ?? "");
    form.reset();
    if (!recipient) throw new Error("该主机未登记环境加密密钥。");
    if (/[\0\r\n]/.test(value) || new TextEncoder().encode(value).length > 8192)
      throw new Error("请输入最多 8192 字节的单行环境变量值。");
    return encryptEnvironment(recipient, { file, key, value, revision, host: hostId });
  }

  function submit(
    form: HTMLFormElement,
    file: string,
    key: string,
    onSuccess?: (data: { id: number }) => void,
  ) {
    write.mutate(encrypt(form, file, key), { onSuccess });
  }
  return { ...write, submit };
}
