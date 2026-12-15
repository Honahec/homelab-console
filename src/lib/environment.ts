import { MessageError } from "@/i18n/message-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, apiResponse } from "@/lib/api";
import { encryptEnvironment } from "@/lib/credentials";
import { validateInitialValue } from "@/lib/dotenv";

import type { CredentialProgress, HostRun } from "../../shared/host-progress";

export interface HostTunnelInfo {
  configured: boolean;
  bindingName: string;
  tokenSecretName: string;
  tunnelName: string;
  serviceName: string;
  workerName: string;
  accountId?: string;
}

interface OperationState {
  runs: HostRun[];
  progress?: CredentialProgress | null;
  ready: boolean;
  recipient?: string;
  redeployed?: boolean;
  tunnel?: HostTunnelInfo;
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
      if (current?.status === "completed") {
        return !progress && runId && current.conclusion === "success" && !query.state.data?.redeployed
          ? 20_000 : false;
      }
      return progress ? 4000 : 8000;
    },
  });
}

type EnvironmentValues = Record<string, Record<string, string | null>>;

export function useEnvironmentRead(hostId: string, revision: string) {
  const [state, setState] = useState<{
    pending?: boolean;
    values?: EnvironmentValues;
    url?: string;
    error?: MessageError;
  }>({});
  const cancel = useRef<() => void>(undefined);
  useEffect(() => () => cancel.current?.(), []);

  function clear() {
    cancel.current?.();
    setState({});
  }

  function load(files: Record<string, string[]>) {
    cancel.current?.();
    setState({ pending: true });
    let active = true;
    let timer: number;
    cancel.current = () => {
      active = false;
      window.clearTimeout(timer);
    };

    function fail(error: unknown) {
      if (!active) return;
      setState((current) => ({
        ...current,
        pending: false,
        error:
          error instanceof MessageError && error.key
            ? error
            : new MessageError("errors.environmentReadFailed"),
      }));
    }

    async function start() {
      const { armor, Decrypter, generateX25519Identity, identityToRecipient } =
        await import("age-encryption");
      const identity = await generateX25519Identity();
      const recipient = await identityToRecipient(identity);
      if (!active) return;
      const path = `hosts/${hostId}/environment/read`;
      async function showValues(ciphertext: string) {
        if (!active) return;
        const decrypter = new Decrypter();
        decrypter.addIdentity(identity);
        const plain = await decrypter.decrypt(armor.decode(ciphertext), "text");
        if (active) setState({ values: JSON.parse(plain) as EnvironmentValues });
      }
      const response = await apiResponse(path, {
        revision,
        recipient,
        files,
      });
      if (!active) return;
      if (response.headers.get("Content-Type") === "application/octet-stream") {
        await showValues(await response.text());
        return;
      }
      const { id, url } = await response.json() as { id: number; url: string };
      if (!active) return;
      setState({ pending: true, url });
      const deadline = Date.now() + 900_000;

      async function poll() {
        const { ciphertext } = await api<{ ciphertext: string | null }>(
          `${path}/${id}?revision=${revision}`,
        );
        if (!active) return;
        if (ciphertext) {
          await showValues(ciphertext);
        } else if (Date.now() >= deadline) {
          throw new MessageError("errors.environmentReadTimedOut");
        } else {
          timer = window.setTimeout(() => void poll().catch(fail), 4000);
        }
      }
      await poll();
    }

    void start().catch(fail);
  }

  return { ...state, load, clear };
}

export function useEnvironmentWrite(
  hostId: string,
  revision: string,
  receipt: string,
  recipient?: string,
) {
  const client = useQueryClient();
  const [retry, setRetry] = useState<{
    file: string;
    key: string;
    revision: string;
    recipient: string;
    payload: string;
    expiresAt: number;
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

    if (!recipient) throw new MessageError("environment.missingRecipient");
    validateInitialValue(value);
    if (retry) {
      if (
        file !== retry.file ||
        key !== retry.key ||
        recipient !== retry.recipient ||
        revision !== retry.revision ||
        Date.now() >= retry.expiresAt
      )
        throw new MessageError("environment.expiredRequest");
      return retry.payload;
    }
    const expiresAt = Date.now() + 900_000;
    const payload = await encryptEnvironment(recipient, {
      file,
      key,
      value,
      revision,
      host: hostId,
    });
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
