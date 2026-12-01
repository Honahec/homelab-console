import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useId } from "react";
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
  label,
  value,
  values,
  hint,
  change,
}: {
  label: string;
  value: string;
  values: string[];
  hint?: string;
  change: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        value={value}
        onValueChange={(next) => {
          if (next !== null) change(next);
        }}
      >
        <SelectTrigger
          id={id}
          aria-label={label}
          aria-describedby={hint ? id + "-hint" : undefined}
        >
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
      {hint && <FieldDescription id={id + "-hint"}>{hint}</FieldDescription>}
    </Field>
  );
}

export function ReferenceField({
  label,
  value,
  values,
  hint,
  change,
}: {
  label: string;
  value: string;
  values: string[];
  hint?: string;
  change: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox items={values} value={value || null} onValueChange={(next) => change(next ?? "")}>
        <ComboboxInput
          aria-describedby={hint ? id + "-hint" : undefined}
          id={id}
          placeholder="搜索"
          showClear
        />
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
      {hint && <FieldDescription id={id + "-hint"}>{hint}</FieldDescription>}
    </Field>
  );
}

export function NetworkField({
  hint,
  hostNetworks,
  value,
  change,
}: {
  hint?: string;
  hostNetworks: Record<string, unknown>;
  value: string[];
  change: (networks: string[]) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel>容器网络</FieldLabel>
      <ToggleGroup
        multiple
        variant="outline"
        value={value}
        onValueChange={change}
        aria-label="容器网络"
        aria-describedby={hint ? id : undefined}
      >
        {Object.keys(hostNetworks).map((network) => (
          <ToggleGroupItem key={network} value={network}>
            {network}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {hint && <FieldDescription id={id}>{hint}</FieldDescription>}
    </Field>
  );
}
