import { useId, useState, type ClipboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Issue } from "./Controls";
import { isOfficialPostgres, readInitialEnvironment } from "./lib/initial-environment";
import { MessageError } from "./i18n/message-error";
import { serviceEnvironment } from "./lib/environment-sources";
import { parseEnvironmentPaste } from "./lib/dotenv";
import type { Host } from "./lib/cue";

type EnvironmentRow = { id: string; name: string; value: string };

export function InitialEnvironmentFields({
  source,
  available,
  existing = [],
  first = false,
  suggestPassword = false,
}: {
  source: string;
  available: boolean;
  existing?: string[];
  first?: boolean;
  suggestPassword?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [rows, setRows] = useState<EnvironmentRow[]>(() =>
    first ? [{ id: "first", name: "", value: "" }] : [],
  );
  const [dismissed, setDismissed] = useState(false);
  const add = (name = "") => {
    const empty = name && rows.find((row) => !row.name);
    setRows(
      empty
        ? rows.map((row) => (row === empty ? { ...row, name } : row))
        : [...rows, { id: crypto.randomUUID(), name, value: "" }],
    );
  };
  const pg = isOfficialPostgres(source);
  const password = "POSTGRES_PASSWORD";
  const automatic =
    suggestPassword && available && pg && !dismissed && !rows.some((r) => r.name === password);
  const visibleRows = automatic ? [{ id: "postgres", name: password, value: "" }, ...rows] : rows;
  const [pasteError, setPasteError] = useState<unknown>();
  function changeRow(
    row: EnvironmentRow,
    update?: Partial<Pick<EnvironmentRow, "name" | "value">>,
  ) {
    const current = automatic && row.id === "postgres" ? visibleRows : rows;
    if (automatic && row.id === "postgres") setDismissed(true);
    setPasteError(undefined);
    setRows(
      update
        ? current.map((item) => (item.id === row.id ? { ...item, ...update } : item))
        : current.filter((item) => item.id !== row.id),
    );
  }
  function paste(event: ClipboardEvent<HTMLDivElement>) {
    if (!available) return;
    const text = event.clipboardData.getData("text/plain");
    const target = event.target;
    const valueField = target instanceof HTMLInputElement && target.name === "envValue";
    const multipleLines = /[\n\r]/.test(text.trim());
    if (!multipleLines && (valueField || !text.includes("="))) return;

    event.preventDefault();
    try {
      const entries = parseEnvironmentPaste(text);
      if (!entries.size) return;
      // Reuse named placeholders (including the suggested PostgreSQL password),
      // and keep every row that already contains operator input.
      const next = visibleRows.filter((row) => row.name || row.value);
      const empty = visibleRows.filter((row) => !row.name && !row.value);
      const declared = new Set(existing);
      for (const [name, value] of entries) {
        const index = next.findIndex((row) => row.name.trim() === name);
        if (declared.has(name) || (index >= 0 && next[index].value))
          throw new MessageError("environment.duplicateName", undefined, { name });
        if (index >= 0) next[index] = { ...next[index], name, value };
        else next.push({ id: empty.shift()?.id ?? crypto.randomUUID(), name, value });
      }
      if (automatic) setDismissed(true);
      setRows(next);
      setPasteError(undefined);
    } catch (error) {
      setPasteError(error);
    }
  }
  return (
    <FieldGroup className="gap-3" onPaste={paste}>
      {visibleRows.map((row) => (
        <div
          key={row.id}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2"
        >
          <Field>
            <FieldLabel htmlFor={id + row.id + "key"}>{t("environment.variableName")}</FieldLabel>
            <Input
              id={id + row.id + "key"}
              name="envName"
              required
              autoComplete="off"
              spellCheck={false}
              value={row.name}
              placeholder={t("environment.pastePlaceholder")}
              onChange={(e) => changeRow(row, { name: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={id + row.id + "value"}>{t("environment.initialValue")}</FieldLabel>
            <Input
              id={id + row.id + "value"}
              name="envValue"
              type="text"
              value={row.value}
              onChange={(e) => changeRow(row, { value: e.target.value })}
              required={pg && row.name === password}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </Field>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("environment.removeVariable")}
            onClick={() => changeRow(row)}
          >
            <X />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!available}
          onClick={() => add()}
        >
          <Plus data-icon="inline-start" />
          {t("environment.addVariable")}
        </Button>
        {available &&
          pg &&
          !existing.includes(password) &&
          !visibleRows.some((r) => r.name === password) && (
            <Button type="button" variant="link" size="sm" onClick={() => add(password)}>
              {t("environment.addPostgresPassword")}
            </Button>
          )}
      </div>
      <Issue error={pasteError} />
      {!available && <FieldDescription>{t("environment.initialUnavailable")}</FieldDescription>}
    </FieldGroup>
  );
}

export function AddServiceVariables({
  host,
  hostId,
  serviceId,
  available,
  stage,
}: {
  host: Host;
  hostId: string;
  serviceId: string;
  available: boolean;
  stage: (initial: Record<string, string>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const save = useMutation({
    mutationFn: (work: Promise<void>) => work,
    onSuccess: () => setEditing(false),
  });
  const service = host.services[serviceId];
  return editing ? (
    <form
      className="my-3 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        save.mutate(
          (async () => {
            const initial = await readInitialEnvironment(data, hostId, serviceId, host);
            if (!initial) throw new MessageError("environment.invalidName");
            await stage(initial);
          })(),
        );
      }}
    >
      <fieldset disabled={save.isPending} className="min-w-0">
        <InitialEnvironmentFields
          first
          available={available}
          source={service.image.source}
          existing={[...serviceEnvironment(host, hostId, serviceId).keys()]}
        />
      </fieldset>
      <Issue error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {t("controls.stageChanges")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={save.isPending}
          onClick={() => setEditing(false)}
        >
          {t("activity.cancel")}
        </Button>
      </div>
    </form>
  ) : (
    <div className="mt-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!available}
        onClick={() => {
          save.reset();
          setEditing(true);
        }}
      >
        <Plus data-icon="inline-start" />
        {t("environment.addVariable")}
      </Button>
      {!available && <FieldDescription>{t("environment.initialUnavailable")}</FieldDescription>}
    </div>
  );
}
