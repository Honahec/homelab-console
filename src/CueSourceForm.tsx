import { acceptCompletion, closeBrackets, closeBracketsKeymap, completionKeymap, startCompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { diagnosticCount, forEachDiagnostic, lintGutter, lintKeymap, nextDiagnostic, openLintPanel } from "@codemirror/lint";
import { LSPClient, serverCompletion, serverDiagnostics } from "@codemirror/lsp-client";
import { Annotation, Compartment, EditorState, Transaction } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { cue as cueLanguage } from "codemirror-lang-cue";
import { Braces, CircleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldTitle } from "@/components/ui/field";
import { cueLanguagePort } from "@/lib/cue-client";
import type { CueWorkspace } from "@/lib/cue-client";
import { EditMark } from "./EditMark";
import type { editState } from "./EditMark";

const externalInput = Annotation.define<boolean>();

const cueHighlighting = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.comment, color: "var(--muted-foreground)", fontStyle: "italic" },
  { tag: tags.string, color: "var(--success)" },
  { tag: [tags.keyword, tags.typeName, tags.attributeName], color: "var(--info)", fontWeight: "600" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--warning)" },
  { tag: tags.definition(tags.propertyName), color: "var(--foreground)", fontWeight: "600" },
  { tag: tags.operator, color: "var(--muted-foreground)" },
]));

const editorTheme = EditorView.theme({
  "&": {
    color: "var(--foreground)",
    backgroundColor: "var(--background)",
    border: "1px solid var(--input)",
    borderRadius: "var(--radius)",
    fontSize: "0.8125rem",
    lineHeight: "1.65",
  },
  "&.cm-focused": { outline: "2px solid var(--ring)", outlineOffset: "2px" },
  "&:has(.cm-content[aria-invalid=true])": { borderColor: "var(--destructive)" },
  ".cm-scroller": { minHeight: "15rem", maxHeight: "min(55dvh, 36rem)", overflow: "auto" },
  ".cm-content": { caretColor: "var(--foreground)", padding: "0.625rem 0" },
  ".cm-line": { padding: "0 0.625rem" },
  ".cm-gutters": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    borderRight: "1px solid var(--border)",
    borderStartStartRadius: "var(--radius)",
    borderEndStartRadius: "var(--radius)",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 0.5rem" },
  ".cm-activeLine": { backgroundColor: "var(--accent)" },
  ".cm-tooltip, .cm-panels": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    borderColor: "var(--border)",
    borderRadius: "var(--radius)",
  },
  ".cm-tooltip ul li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".cm-panel-lint li[aria-selected]": { backgroundColor: "var(--accent)" },
  ".cm-diagnostic": { overflowWrap: "anywhere", whiteSpace: "normal" },
  ".cm-diagnostic-error": { borderLeftColor: "var(--destructive)" },
});

export default function CueSourceForm({
  filename,
  files,
  prefix,
  suffix,
  label,
  value,
  state,
  busy,
  onChange,
  onSubmit,
  onReset,
}: CueWorkspace & {
  label: string;
  value: string;
  state: ReturnType<typeof editState>;
  busy: boolean;
  onChange: (text: string) => void;
  onSubmit: (event: FormEvent) => Promise<void>;
  onReset?: () => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const errorId = useId();
  const parent = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>(null);
  const readOnly = useRef(new Compartment());
  const input = useRef({ value, onChange, busy });
  const [problem, setProblem] = useState<{ count: number; message: string; line: number }>();
  useEffect(() => {
    input.current = { value, onChange, busy };
  }, [value, onChange, busy]);

  useEffect(() => {
    const port = cueLanguagePort();
    const listeners = new Map<(message: string) => void, (event: MessageEvent) => void>();
    const client = new LSPClient({
      initializationOptions: { filename, files, prefix, suffix } satisfies CueWorkspace,
      extensions: [serverDiagnostics()],
    }).connect({
      send: (message) => port.postMessage(JSON.parse(message)),
      subscribe: (handler) => {
        const listener = (event: MessageEvent) => handler(JSON.stringify(event.data));
        listeners.set(handler, listener);
        port.addEventListener("message", listener);
        port.start();
      },
      unsubscribe: (handler) => {
        const listener = listeners.get(handler);
        if (listener) port.removeEventListener("message", listener);
        listeners.delete(handler);
      },
    });
    const initialized = client.initializing;
    void initialized.catch(() => undefined);
    const view = new EditorView({
      parent: parent.current!,
      doc: input.current.value,
      extensions: [
        EditorView.contentAttributes.of((view) => ({
          "aria-labelledby": labelId,
          "aria-describedby": errorId,
          "aria-invalid": String(diagnosticCount(view.state) > 0),
          spellcheck: "false",
          autocapitalize: "off",
          autocorrect: "off",
        })),
        readOnly.current.of(EditorState.readOnly.of(input.current.busy)),
        editorTheme,
        cueLanguage(),
        cueHighlighting,
        EditorState.tabSize.of(2),
        lineNumbers(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        indentOnInput(),
        closeBrackets(),
        lintGutter(),
        client.plugin("file:///" + filename.split("/").map(encodeURIComponent).join("/"), "cue"),
        serverCompletion({ override: true }),
        keymap.of([
          { key: "Tab", run: acceptCompletion },
          ...completionKeymap,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...lintKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && update.transactions.some((tr) => !tr.annotation(externalInput)))
            input.current.onChange(update.state.doc.toString());
          const count = diagnosticCount(update.state);
          let first: { count: number; message: string; line: number } | undefined;
          forEachDiagnostic(update.state, (diagnostic, from) => {
            first ??= { count, message: diagnostic.message, line: update.state.doc.lineAt(from).number };
          });
          setProblem((previous) =>
            previous?.message === first?.message && previous?.count === first?.count && previous?.line === first?.line
              ? previous : first,
          );
        }),
      ],
    });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      setProblem(undefined);
      view.destroy();
      const close = () => {
        client.disconnect();
        port.postMessage({ jsonrpc: "2.0", method: "exit" });
        port.close();
      };
      // Strict Mode can teardown the view before initialize has replied.
      void initialized.then(close, close);
    };
  }, [filename, files, prefix, suffix, labelId, errorId]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    const next = value.replace(/\r\n?/g, "\n");
    if (next !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: next },
        annotations: [externalInput.of(true), Transaction.addToHistory.of(false)],
      });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: readOnly.current.reconfigure(EditorState.readOnly.of(busy)) });
  }, [busy]);

  return (
    <form onSubmit={onSubmit}>
      <FieldGroup className="gap-4">
        <Field className="min-w-0 gap-2" data-invalid={Boolean(problem)}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <FieldTitle id={labelId}>{label}</FieldTitle>
              <EditMark state={state} />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy}
              onClick={() => {
                const view = viewRef.current;
                if (!view) return;
                view.focus();
                startCompletion(view);
              }}
            >
              <Braces data-icon="inline-start" />
              {t("cue.completions")}
            </Button>
          </div>
          <div className="min-w-0" ref={parent} />
          <div id={errorId} role="status" className={problem ? "min-w-0 text-sm text-destructive" : "sr-only"}>
            {problem && (
              <div className="flex flex-wrap items-baseline gap-x-2">
                <Button
                  variant="link"
                  size="xs"
                  type="button"
                  className="h-auto px-0 text-destructive"
                  onClick={() => {
                    const view = viewRef.current;
                    if (!view) return;
                    view.focus();
                    if (problem.count > 1) openLintPanel(view);
                    else nextDiagnostic(view);
                  }}
                >
                  <CircleAlert data-icon="inline-start" />
                  {t("cue.diagnosticLine", { line: problem.line })}
                </Button>
                <span className="wrap-anywhere">{problem.message}</span>
              </div>
            )}
          </div>
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy}>{t("workspace.formatAndStage")}</Button>
          {onReset && (
            <Button type="button" variant="ghost" disabled={busy} onClick={onReset}>
              {t("workspace.revertInput")}
            </Button>
          )}
        </div>
      </FieldGroup>
    </form>
  );
}
