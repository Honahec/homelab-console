import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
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
  const { t } = useTranslation();
  const client = useQueryClient();
  const [retry, setRetry] = useState<{
    file: string; key: string; revision: string; recipient: string; payload: string; expiresAt: number;
  }>();
  const write = useMutation({
    mutationFn: async (encrypted: Promise<string>) =>
      api<{ id: number }>("hosts/" + hostId + "/environment", {
        revision,
        payload: await encrypted,
      }),
    onSuccess: ({ id }) => {
      setRetry(undefined);
      sessionStorage.setItem(receipt, String(id));
      void client.invalidateQueries({ queryKey: ["host", hostId] });
    },
  });

  async function encrypt(form: HTMLFormElement, file: string, key: string) {
    const value = String(new FormData(form).get("value") ?? "");

    if (!recipient) throw new Error(t("environment.thisHostHasNoRegisteredEnvironmentEncryptionKeyDetail"));
    if (/[\0\r\n]/.test(value) || new TextEncoder().encode(value).length > 8192)
      throw new Error(t("environment.enterASingleLineEnvironmentValueOfUp"));
    if (retry) {
      if (file !== retry.file || key !== retry.key || recipient !== retry.recipient ||
          revision !== retry.revision || Date.now() >= retry.expiresAt)
        throw new Error(t("environment.theEncryptedRequestExpiredEnterTheNewValue"));
      return retry.payload;
    }
    const expiresAt = Date.now() + 900_000;
    const payload = await encryptEnvironment(recipient, { file, key, value, revision, host: hostId });
    form.reset();
    setRetry({ payload, file, key, recipient, revision, expiresAt });
    return payload;
  }

  function submit(
    form: HTMLFormElement,
    file: string,
    key: string,
    onSuccess?: (data: { id: number }) => void,
  ) {
    write.mutate(encrypt(form, file, key), { onSuccess });
  }
  function reset() {
    setRetry(undefined);
    write.reset();
  }
  return { ...write, submit, reset, canRetry: Boolean(retry && write.isError) };
}
