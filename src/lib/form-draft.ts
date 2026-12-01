import { createContext, useContext, useState, type SetStateAction } from "react";

// Unstaged form inputs survive navigation within this tab. Only explicitly staged
// host configuration is persisted across reloads. Credential fields do not use this cache.
export const DraftScope = createContext("");
const fields = new Map<string, { base: string | undefined; value: unknown }>();
export function clearFormDrafts(scope: string) {
  for (const key of fields.keys()) if (key.startsWith(scope + "/")) fields.delete(key);
}
export function useFormDraft<T>(field: string, initial: T): [T, (next: SetStateAction<T>) => void] {
  const scope = useContext(DraftScope);
  const key = scope + "/" + field;
  const base = JSON.stringify(initial);
  const [value, setValue] = useState<T>(() => {
    const previous = fields.get(key);
    return previous && previous.base === base ? (previous.value as T) : initial;
  });
  return [
    value,
    (next) => {
      const updated = typeof next === "function" ? (next as (value: T) => T)(value) : next;
      fields.set(key, { base, value: updated });
      setValue(updated);
    },
  ];
}
