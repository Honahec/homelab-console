import type { OperationEntry, TraceSpan } from "../shared/operation-log.ts";

interface SpanMetadata {
  spanId: string;
  spanName: string;
  parentSpanId?: string;
  service: string;
  duration?: number;
  startTime?: number;
  endTime?: number;
  startTimeNs?: string;
  endTimeNs?: string;
  spanStatus?: string;
  statusCode?: number;
  url?: string;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function attribute(data: Record<string, unknown>, key: string): unknown {
  return data[key] ?? key.split(".").reduce<unknown>((value, part) => record(value)[part], data);
}

function milliseconds(ns?: string) {
  return ns && /^\d{1,20}$/.test(ns) ? Number(ns) / 1e6 : undefined;
}

function destination(value: unknown, base: unknown) {
  if (typeof value !== "string") return;
  try {
    const relative = value.startsWith("/") && !value.startsWith("//");
    const url = new URL(value, relative ? "https://trace.invalid" : undefined);
    if (!["http:", "https:"].includes(url.protocol)) return;
    const host = relative
      ? typeof base === "string" && /^[a-z\d.:-]+$/i.test(base)
        ? base
        : ""
      : url.host;
    return host + url.pathname.replace(/(\/accounts\/)\w{32}(?=\/|$)/gi, "$1[redacted]");
  } catch {
    return;
  }
}

// Only project selected attributes. Raw events may include headers, query strings or payloads.
export function traceSpan(meta: SpanMetadata, source: unknown, root?: OperationEntry): TraceSpan {
  if (typeof source === "string" && source.trimStart().startsWith("{")) {
    try {
      source = JSON.parse(source);
    } catch {
      // Plain-text telemetry still has indexed span metadata.
    }
  }
  const data = record(source);
  const attributes = record(data.attributes);
  const get = (key: string) => attribute(attributes, key) ?? attribute(data, key);
  const start = milliseconds(meta.startTimeNs) ?? meta.startTime;
  const end = milliseconds(meta.endTimeNs) ?? meta.endTime;
  const method = get("http.request.method") ?? root?.method;
  const status = Number(get("http.response.status_code") ?? meta.statusCode ?? root?.status);
  const details: TraceSpan["attributes"] = {};
  for (const key of [
    "cloudflare.colo",
    "cloudflare.ray_id",
    "cloudflare.script_version.id",
    "faas.invoked_region",
    "network.protocol.version",
    "http.request.body.size",
    "http.response.body.size",
  ]) {
    const value = get(key);
    if (typeof value === "number" || typeof value === "string") details[key] = value;
  }
  return {
    id: meta.spanId,
    parentId: meta.parentSpanId,
    name: meta.spanName,
    service: meta.service,
    method: typeof method === "string" ? method : undefined,
    destination:
      destination(get("url.full") ?? get("url.path") ?? meta.url, get("server.address")) ??
      root?.route,
    startMs: start ?? (root ? Date.parse(root.time) : undefined),
    durationMs:
      meta.duration ??
      (start !== undefined && end !== undefined && end >= start ? end - start : root?.durationMs),
    httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
    status: meta.spanStatus,
    attributes: details,
  };
}
