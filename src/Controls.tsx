import { EditMark, type editState } from "./EditMark";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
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

export function SectionActions({ revert, disabled }: { revert: ReactNode; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-4">
      <Button type="submit" disabled={disabled}>
        暂存变更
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
  return error ? (
    <Alert variant="destructive">
      <AlertDescription className="wrap-anywhere">
        {error instanceof Error ? error.message : String(error)}
      </AlertDescription>
    </Alert>
  ) : null;
}

export function EnumField({
  state,
  label,
  value,
  values,
  change,
}: {
  state?: ReturnType<typeof editState>;
  label: string;
  value: string;
  values: string[];
  change: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <EditMark state={state} />
      </div>
      <Select
        value={value}
        onValueChange={(next) => {
          if (next !== null) change(next);
        }}
      >
        <SelectTrigger id={id} aria-label={label}>
          <SelectValue>{value || "默认"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {values.map((item) => (
              <SelectItem key={item} value={item}>
                {item || "默认"}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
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
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox items={values} value={value || null} onValueChange={(next) => change(next ?? "")}>
        <ComboboxInput id={id} placeholder="搜索" showClear />
        <ComboboxContent>
          <ComboboxEmpty>没有可用选项</ComboboxEmpty>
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
  return (
    <Field>
      <div className="flex items-center gap-1">
        <FieldLabel>容器网络</FieldLabel>
        <EditMark state={state} />
      </div>
      <ToggleGroup
        multiple
        variant="outline"
        value={value}
        onValueChange={change}
        aria-label="容器网络"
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
