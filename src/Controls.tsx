import { ApiError } from "./lib/api";
import { MessageError } from "./i18n/message-error";
import { useTranslation } from "react-i18next";
import { EditMark, type editState } from "./EditMark";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function SectionActions({ revert, disabled }: { revert: ReactNode; disabled: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-4">
      <Button type="submit" disabled={disabled}>
        {t("controls.stageChanges")}
      </Button>
      {revert}
    </div>
  );
}

export function ListFieldHeader({
  title,
  state,
  children,
}: {
  title: string;
  state: ReturnType<typeof editState>;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium">{title}</h3>
        <EditMark state={state} />
      </div>
      {children}
    </div>
  );
}

export function Issue({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return error ? (
    <Alert variant="destructive">
      <AlertDescription className="wrap-anywhere">
        {error instanceof MessageError && error.key
          ? t(error.key, { ...error.values, defaultValue: error.message })
          : error instanceof Error
            ? error.message
            : String(error)}
        {error instanceof ApiError && error.requestId && (
          <span className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span>{t("operations.requestId")}</span>
            <code>{error.requestId}</code>
          </span>
        )}
      </AlertDescription>
    </Alert>
  ) : null;
}

export function EnumField({
  state,
  label,
  help,
  description,
  disabled,
  labels,
  value,
  values,
  change,
}: {
  state?: ReturnType<typeof editState>;
  label: string;
  help?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  labels?: Record<string, string>;
  value: string;
  values: string[];
  change: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const display = (item: string) => (item ? (labels?.[item] ?? item) : t("controls.default"));
  return (
    <Field>
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {help}
        <EditMark state={state} />
      </div>
      <Select
        disabled={disabled}
        value={value}
        onValueChange={(next) => {
          if (next !== null) change(next);
        }}
      >
        <SelectTrigger id={id} aria-label={label}>
          <SelectValue>{display(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {values.map((item) => (
              <SelectItem key={item} value={item}>
                {display(item)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

export function ReferenceField({
  label,
  value,
  values,
  change,
}: {
  label: string;
  value: string;
  values: string[];
  change: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox items={values} value={value || null} onValueChange={(next) => change(next ?? "")}>
        <ComboboxInput id={id} placeholder={t("controls.search")} showClear />
        <ComboboxContent>
          <ComboboxEmpty>{t("controls.noOptionsAvailable")}</ComboboxEmpty>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                {item}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}

export function NetworkField({
  state,
  hostNetworks,
  value,
  change,
}: {
  state?: ReturnType<typeof editState>;
  hostNetworks: Record<string, unknown>;
  value: string[];
  change: (networks: string[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field>
      <div className="flex items-center gap-1">
        <FieldLabel>{t("controls.containerNetworks")}</FieldLabel>
        <EditMark state={state} />
      </div>
      <ToggleGroup
        multiple
        variant="outline"
        value={value}
        onValueChange={change}
        aria-label={t("controls.containerNetworks")}
      >
        {Object.keys(hostNetworks).map((network) => (
          <ToggleGroupItem key={network} value={network}>
            {network}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Field>
  );
}
