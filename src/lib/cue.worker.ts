import {
  BrowserMessageReader,
  BrowserMessageWriter,
  CompletionItemKind,
  CompletionRequest,
  createProtocolConnection,
  DiagnosticSeverity,
  DidChangeTextDocumentNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  ExitNotification,
  InitializeRequest,
  PublishDiagnosticsNotification,
  TextDocumentSyncKind,
} from "vscode-languageserver-protocol/browser";
import type { Diagnostic, Position, TextDocumentItem } from "vscode-languageserver-protocol/browser";
import { MessageError } from "@/i18n/message-error";
import wasmRuntimeUrl from "../generated/wasm_exec.js?url";
import type { CueFiles, CueRange, CueRequest, CueWorkerMessage, CueWorkerReply, CueWorkspace } from "./cue-client";

const editorParts = import.meta.glob<string>("../generated/editor.wasm.part-*", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});

type Runtime = {
  importObject: WebAssembly.Imports;
  run(instance: WebAssembly.Instance): Promise<void>;
};
const runtime = globalThis as typeof globalThis & {
  Go: new () => Runtime;
  homelabCue: (request: string) => string;
};
let ready: Promise<void> | undefined;

async function loadEditor() {
  const [parts] = await Promise.all([
    Promise.all(Object.keys(editorParts).sort().map(async (name) => {
      const response = await fetch(editorParts[name]);
      if (!response.ok) throw new MessageError("cue.couldNotLoadTheCueRuntime");
      return response.arrayBuffer();
    })),
    import(/* @vite-ignore */ wasmRuntimeUrl).catch(() => {
      throw new MessageError("cue.couldNotLoadTheCueTools");
    }),
  ]);
  const go = new runtime.Go();
  const binary = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  const { instance } = await WebAssembly.instantiateStreaming(
    new Response(binary, { headers: { "Content-Type": "application/wasm" } }),
    go.importObject,
  );
  void go.run(instance);
}

type LanguageRequest =
  | { action: "diagnostics"; files: CueFiles; filename: string; range?: CueRange }
  | { action: "complete"; files: CueFiles; source: string; offset: number };

async function runCue<T>(request: CueRequest | LanguageRequest): Promise<T> {
  ready ??= loadEditor().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  await ready;
  const result = JSON.parse(runtime.homelabCue(JSON.stringify(request))) as { error?: string; value: T };
  if (result.error) throw new Error(result.error);
  return result.value;
}

const worker = self as unknown as Pick<MessagePort, "postMessage" | "addEventListener">;
worker.addEventListener("message", async ({ data }: MessageEvent<CueWorkerMessage>) => {
  if ("port" in data) {
    serveLanguage(data.port);
    return;
  }
  let reply: CueWorkerReply;
  try {
    reply = { id: data.id, value: await runCue(data.request) };
  } catch (error) {
    reply = {
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
      key: error instanceof MessageError ? error.key : undefined,
    };
  }
  worker.postMessage(reply);
});

function serveLanguage(port: MessagePort) {
  port.start();
  const connection = createProtocolConnection(new BrowserMessageReader(port), new BrowserMessageWriter(port));
  let workspace: CueWorkspace;
  let document: TextDocumentItem | undefined;
  let validationTimer: ReturnType<typeof setTimeout>;

  connection.onRequest(InitializeRequest.type, (params) => {
    workspace = params.initializationOptions as CueWorkspace;
    return {
      capabilities: {
        textDocumentSync: { openClose: true, change: TextDocumentSyncKind.Full },
        completionProvider: { triggerCharacters: ['"', ":", " ", "[", ","] },
      },
    };
  });
  connection.onNotification(DidOpenTextDocumentNotification.type, ({ textDocument }) => {
    document = textDocument;
    queueDiagnostics();
  });
  connection.onNotification(DidChangeTextDocumentNotification.type, ({ textDocument, contentChanges }) => {
    if (document?.uri !== textDocument.uri || contentChanges.length === 0) return;
    document = { ...document, version: textDocument.version, text: contentChanges[0].text };
    queueDiagnostics();
  });
  connection.onNotification(DidCloseTextDocumentNotification.type, () => {
    clearTimeout(validationTimer);
    document = undefined;
  });
  connection.onNotification(ExitNotification.type, () => {
    clearTimeout(validationTimer);
    document = undefined;
    connection.dispose();
    port.close();
  });

  function queueDiagnostics() {
    clearTimeout(validationTimer);
    validationTimer = setTimeout(() => void publishDiagnostics().catch(() => undefined), 180);
  }

  async function publishDiagnostics() {
    const current = document;
    if (!current) return;
    const { filename, files, prefix = "", suffix = "" } = workspace;
    const { text, uri, version } = current;
    const errors = await runCue<{ offset: number; message: string }[] | null>({
      action: "diagnostics",
      filename,
      files: { ...files, [filename]: prefix + text + suffix },
      range: workspace.prefix === undefined ? undefined : { from: prefix.length, to: prefix.length + text.length },
    });
    if (document !== current) return;
    const diagnostics: Diagnostic[] = [];
    for (const { offset, message } of errors ?? []) {
      const start = offset - prefix.length;
      if (start < 0 || start > text.length) continue;
      const end = start + (text.slice(start).match(/^[\p{L}\p{N}_#$-]+/u)?.[0].length ?? 1);
      diagnostics.push({
        range: { start: positionAt(text, start), end: positionAt(text, Math.min(end, text.length)) },
        severity: DiagnosticSeverity.Error,
        message,
        source: "CUE",
      });
    }
    await connection.sendNotification(PublishDiagnosticsNotification.type, { uri, version, diagnostics });
  }

  connection.onRequest(CompletionRequest.type, async ({ textDocument, position }) => {
    const current = document;
    if (current?.uri !== textDocument.uri) return null;
    const { text } = current;
    const { files, prefix = "", suffix = "" } = workspace;
    const { from, to, items } = await runCue<CueRange & {
      items: { label: string; text: string; field?: boolean }[] | null;
    }>({
      action: "complete",
      files,
      source: prefix + text + suffix,
      offset: prefix.length + offsetAt(text, position),
    });
    if (document !== current || !items?.length || from < prefix.length || to > prefix.length + text.length) return null;
    const range = { start: positionAt(text, from - prefix.length), end: positionAt(text, to - prefix.length) };
    return items.map((item) => ({
      label: item.label,
      filterText: text[from - prefix.length] === '"' ? item.text.trimEnd() : item.label,
      kind: item.field ? CompletionItemKind.Field : CompletionItemKind.Value,
      textEdit: { range, newText: item.text },
    }));
  });
  connection.listen();
}

function positionAt(text: string, offset: number): Position {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines.at(-1)!.length };
}

function offsetAt(text: string, position: Position) {
  const lines = text.split("\n");
  const before = lines.slice(0, position.line).reduce((offset, line) => offset + line.length + 1, 0);
  return before + position.character;
}
