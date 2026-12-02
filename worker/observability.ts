import type { Context } from "hono";
import { z } from "zod";
import type { OperationTrace } from "../shared/operation-log.ts";
import { traceSpan } from "./trace-span.ts";
import { ConsoleError } from "./console-error.ts";
import type { Environment } from "./session.ts";
import manifest from "../package.json" with { type: "json" };

declare const __CONSOLE_WORKER_NAME__: string;
const week = 7 * 24 * 60 * 60 * 1000;
const operation = z.object({
  requestId: z.uuid(),
  time: z.iso.datetime(),
  method: z.string(),
  route: z.string(),
  project: z.string(),
  actor: z.string().optional(),
  target: z.string().optional(),
  status: z.number(),
  durationMs: z.number(),
  code: z.string().optional(),
  diagnosis: z.string().optional(),
  permissions: z.string().optional(),
  values: z
    .object({
      path: z.string().optional(),
      branch: z.string().optional(),
      files: z.string().optional(),
    })
    .optional(),
  run: z.number().optional(),
  pull: z.number().optional(),
});
const eventsResponse = z.object({
  success: z.literal(true),
  result: z.object({
    events: z.object({
      events: z.array(
        z.object({
          source: z.unknown(),
          $metadata: z.object({
            id: z.string(),
            service: z.string(),
            traceId: z.string().optional(),
            spanId: z.string().optional(),
            parentSpanId: z.string().optional(),
            spanName: z.string().optional(),
            duration: z.number().optional(),
            spanStatus: z.string().optional(),
            startTime: z.number().optional(),
            endTime: z.number().optional(),
            startTimeNs: z.string().optional(),
            endTimeNs: z.string().optional(),
            url: z.string().optional(),
            statusCode: z.number().optional(),
          }),
        }),
      ),
    }),
  }),
});

const equals = (key: string, value: string) => ({ key, value, type: "string", operation: "eq" });
function scriptName(c: Context<Environment>) {
  return (
    c.env.CONSOLE_WORKER_NAME ??
    (typeof __CONSOLE_WORKER_NAME__ === "string" ? __CONSOLE_WORKER_NAME__ : manifest.name)
  );
}

async function queryEvents(
  c: Context<Environment>,
  filters: object[],
  limit: number,
  offset?: string,
) {
  const { OBSERVABILITY_ACCOUNT_ID: account, OBSERVABILITY_API_TOKEN: token } = c.env;
  if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token)
    throw new ConsoleError(503, "Configure Observability access.", "observabilitySetup");
  const now = Date.now();
  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`,
      {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          queryId: crypto.randomUUID(),
          view: "events",
          limit,
          offset,
          dry: true,
          timeframe: { from: now - week, to: now },
          parameters: { filters: [equals("$metadata.service", scriptName(c)), ...filters] },
        }),
      },
    );
    if (response.status === 401 || response.status === 403)
      throw new ConsoleError(403, "Check Observability token permissions.", "observabilityDenied");
    if (!response.ok) throw new Error();
    return eventsResponse.parse(await response.json()).result.events.events;
  } catch (error) {
    if (error instanceof ConsoleError) throw error;
    throw new ConsoleError(503, "Could not query Observability.", "operationLogUnavailable");
  }
}

function projectFilters(c: Context<Environment>) {
  return [
    equals("event", "console.operation"),
    equals("project", c.get("project").id),
    {
      key: "route",
      type: "string",
      operation: "not_in",
      value: "/api/operations,/api/operations/:requestId/trace",
    },
  ];
}

function projectEntry(
  c: Context<Environment>,
  event: Awaited<ReturnType<typeof queryEvents>>[number],
) {
  const source = operation.safeParse(event.source);
  if (
    event.$metadata.service === scriptName(c) &&
    source.success &&
    source.data.project === c.get("project").id
  )
    return source.data;
}

export async function listOperations(c: Context<Environment>) {
  const cursor = z.string().min(1).max(256).optional().parse(c.req.query("before"));
  const filters: object[] = projectFilters(c);
  if (c.req.query("failed") === "1")
    filters.push({
      kind: "group",
      filterCombination: "or",
      filters: [
        { key: "status", type: "number", operation: "gte", value: 400 },
        { key: "diagnosis", type: "string", operation: "exists" },
      ],
    });
  const rows = await queryEvents(c, filters, 51, cursor);
  return c.json({
    entries: rows.slice(0, 50).flatMap((row) => projectEntry(c, row) ?? []),
    next: rows.length > 50 ? rows[49].$metadata.id : null,
  });
}

export async function operationTrace(c: Context<Environment>) {
  const requestId = z.uuid().parse(c.req.param("requestId"));
  const [event] = await queryEvents(c, [...projectFilters(c), equals("requestId", requestId)], 1);
  const trace: OperationTrace = { spans: [] };
  const entry = event && projectEntry(c, event);
  if (!entry || entry.requestId !== requestId) return c.json(trace);
  const { traceId, spanId } = event.$metadata;
  if (!traceId || !spanId) return c.json(trace);
  trace.traceId = traceId;
  const rows = await queryEvents(
    c,
    [
      equals("$metadata.traceId", traceId),
      { key: "$metadata.spanName", type: "string", operation: "exists" },
    ],
    2000,
  );
  // A distributed trace can include other invocations. Start at the verified operation's span.
  const spans = rows
    .flatMap(({ $metadata: meta, source }) => {
      if (
        meta.service !== scriptName(c) ||
        meta.traceId !== traceId ||
        !meta.spanId ||
        !meta.spanName
      )
        return [];
      return [
        traceSpan(
          { ...meta, spanId: meta.spanId, spanName: meta.spanName },
          source,
          meta.spanId === spanId ? entry : undefined,
        ),
      ];
    })
    .sort((a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity));
  const children = new Map<string, typeof spans>();
  for (const span of spans) {
    if (!span.parentId) continue;
    const siblings = children.get(span.parentId);
    if (siblings) siblings.push(span);
    else children.set(span.parentId, [span]);
  }
  const root = spans.find((span) => span.id === spanId);
  const queue = root ? [root] : [...(children.get(spanId) ?? [])].reverse();
  const visited = new Set<string>();
  while (queue.length) {
    const span = queue.pop()!;
    if (visited.has(span.id)) continue;
    visited.add(span.id);
    trace.spans.push(span);
    queue.push(...[...(children.get(span.id) ?? [])].reverse());
  }
  trace.truncated = rows.length === 2000;
  return c.json(trace);
}
