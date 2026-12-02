import { MessageError } from "@/i18n/message-error";

export type CueFiles = Record<string, string>;
export type CueRange = { from: number; to: number };
export type CueWorkspace = { filename: string; files: CueFiles; prefix?: string; suffix?: string };

export type CueRequest =
  | { action: "new-key" }
  | { action: "inspect"; files: CueFiles }
  | { action: "format"; source: string }
  | { action: "service-range"; source: string; path: string[] }
  | { action: "format-service"; source: string; original: string; path: string[] }
  | { action: "restore"; source: string; original: string; paths: string[][] }
  | {
      action: "edit";
      source: string;
      path: string[];
      values?: Record<string, unknown>;
      remove?: string[];
    };

export type CueWorkerMessage = { id: number; request: CueRequest } | { port: MessagePort };
export type CueWorkerReply = { id: number } & (
  | { value: unknown }
  | { error: string; key?: string }
);

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

function cueWorker() {
  if (worker) return worker;
  const current = new Worker(new URL("./cue.worker.ts", import.meta.url), { type: "module" });
  current.addEventListener("message", ({ data }: MessageEvent<CueWorkerReply>) => {
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if ("error" in data) call.reject(data.key ? new MessageError(data.key) : new Error(data.error));
    else call.resolve(data.value);
  });
  current.addEventListener("error", () => {
    current.terminate();
    worker = undefined;
    for (const call of pending.values()) call.reject(new MessageError("cue.couldNotLoadTheCueTools"));
    pending.clear();
  });
  worker = current;
  return current;
}

export async function cue<T>(request: CueRequest): Promise<T> {
  const current = cueWorker();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    current.postMessage({ id, request } satisfies CueWorkerMessage);
    pending.set(id, { resolve: (value) => resolve(value as T), reject });
  });
}

export function cueLanguagePort() {
  const current = cueWorker();
  const { port1, port2 } = new MessageChannel();
  current.postMessage({ port: port2 } satisfies CueWorkerMessage, [port2]);
  return port1;
}
