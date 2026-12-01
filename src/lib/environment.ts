import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { encryptEnvironment } from "@/lib/credentials";

import type { CredentialProgress, HostRun } from "../../shared/host-progress";

interface OperationState {
  runs: HostRun[];
  progress?: CredentialProgress | null;
  ready: boolean;
  recipient?: string;
}

export function useHostOperations(
  hostId: string,
  enabled = true,
  runId?: number,
  progress = false,
) {
  return useQuery({
    queryKey: ["host", hostId, progress ? "ssh" : "overview", runId ?? null],
    enabled,
    queryFn: () =>
      api<OperationState>(
        "hosts/" +
          hostId +
          (progress || runId
            ? "?progress=" + (progress ? "ssh" : "environment") + (runId ? "&run=" + runId : "")
            : ""),
      ),
    placeholderData: (previous, query) => (query?.queryKey[1] === hostId ? previous : undefined),
    refetchInterval: (query) => {
      const runs = query.state.data?.runs;
      const current = runId === undefined ? runs?.[0] : runs?.find((run) => run.id === runId);
      if (progress && runId && !current) return 2000;
      if (progress && runs?.[0]?.status !== "completed") return 4000;
      return current?.status === "completed" ? false : progress ? 4000 : 8000;
    },
  });
}

export function useEnvironmentWrite(
  hostId: string,
  revision: string,
  receipt: string,
  recipient?: string,
) {
  const client = useQueryClient();
  const write = useMutation({
    mutationFn: async (encrypted: Promise<string>) =>
      api<{ id: number }>("hosts/" + hostId + "/environment", {
        revision,
        payload: await encrypted,
      }),
    onSuccess: ({ id }) => {
      sessionStorage.setItem(receipt, String(id));
      void client.invalidateQueries({ queryKey: ["host", hostId] });
    },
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
