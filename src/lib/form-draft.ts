import { createContext, useContext, useSyncExternalStore, type SetStateAction } from "react";

// Only unsubmitted, non-secret fields live here. Each scope belongs to a project,
// host. Each field keeps the source from when editing began. Staged host configuration is persisted separately.
export const DraftScope = createContext("");
export const DraftBaseline = createContext("");
const fields = new Map<string, { value: unknown; baseline: string }>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}
export function useHasFormDraft(form: string) {
  const prefix = useContext(DraftScope) + "/" + form + "/";
  return useSyncExternalStore(subscribe, () =>
    Array.from(fields.keys()).some((key) => key.startsWith(prefix)),
  );
}
export function useFormDraftConflict() {
  const prefix = useContext(DraftScope) + "/";
  const baseline = useContext(DraftBaseline);
  return useSyncExternalStore(subscribe, () => {
    for (const [key, entry] of fields) {
      if (key.startsWith(prefix) && entry.baseline !== baseline) return true;
    }
    return false;
  });
}
export function clearFormDrafts(scope: string) {
  for (const key of fields.keys()) if (key.startsWith(scope + "/")) fields.delete(key);
  notify();
}
export function useFormDraft<T>(field: string, initial: T): [T, (next: SetStateAction<T>) => void] {
  const key = useContext(DraftScope) + "/" + field;
  const baseline = useContext(DraftBaseline);
  const entry = useSyncExternalStore(subscribe, () => fields.get(key));
  return [
    entry ? (entry.value as T) : initial,
    (next) => {
      const current = fields.get(key);
      const value = current ? (current.value as T) : initial;
      const updated = typeof next === "function" ? (next as (value: T) => T)(value) : next;
      if (JSON.stringify(updated) === JSON.stringify(initial)) fields.delete(key);
      else fields.set(key, { value: updated, baseline: current?.baseline ?? baseline });
      notify();
    },
  ];
}
