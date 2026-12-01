import { useSyncExternalStore } from "react";

const subscribe = (callback: () => void) => {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
};
export function useLocationParams() {
  return new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
}
export function navigate(params: Record<string, string | number | undefined>) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  if (url.href === location.href) return;
  history.pushState(null, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
export function positiveId(value: string | null) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}
