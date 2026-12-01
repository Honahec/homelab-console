import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { z } from "zod";
import type { OperationEntry } from "../shared/operation-log.ts";
import { hostPattern } from "./github.ts";
import { ConsoleError } from "./console-error.ts";
import type { Environment } from "./session.ts";

// Only this Worker can call the object. One instance per verified GitHub repository ID.
export class OperationLog {
  private sql: SqlStorage;
  constructor(state: DurableObjectState) {
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS operations (id INTEGER PRIMARY KEY AUTOINCREMENT, failed INTEGER NOT NULL, entry TEXT NOT NULL)",
    );
  }

  async fetch(request: Request) {
    if (request.method === "POST") {
      const entry: OperationEntry = await request.json();
      this.sql.exec(
        "INSERT INTO operations (failed, entry) VALUES (?, ?)",
        Number(entry.status >= 400 || Boolean(entry.diagnosis)),
        JSON.stringify(entry),
      );
      this.sql.exec("DELETE FROM operations WHERE id <= last_insert_rowid() - 1000");
      return new Response(null, { status: 204 });
    }
    const params = new URL(request.url).searchParams;
    const before = Number(params.get("before") ?? Number.MAX_SAFE_INTEGER);
    const filter = params.has("failed") ? "AND failed = 1" : "";
    const rows = this.sql
      .exec<{ id: number; entry: string }>(
        `SELECT id, entry FROM operations WHERE id < ? ${filter} ORDER BY id DESC LIMIT 51`,
        before,
      )
      .toArray();
    return Response.json({
      entries: rows.slice(0, 50).map((row) => JSON.parse(row.entry)),
      next: rows.length > 50 ? rows[49].id : null,
    });
  }
}

function projectLog(c: Context<Environment>) {
  return c.env.OPERATIONS.getByName(c.get("project").id);
}

export async function listOperations(c: Context<Environment>) {
  const url = new URL("https://operations.local/");
  const before = z.coerce.number().int().positive().optional().parse(c.req.query("before"));
  if (before) url.searchParams.set("before", String(before));
  if (c.req.query("failed") === "1") url.searchParams.set("failed", "1");
  try {
    const response = await projectLog(c).fetch(url.href);
    if (response.ok)
      return c.body(await response.text(), 200, { "Content-Type": "application/json" });
  } catch {
    /* Return a localized error for storage failures. */
  }
  throw new ConsoleError(503, "Operation log is unavailable.", "operationLogUnavailable");
}

export const recordOperation: MiddlewareHandler<Environment> = async (c, next) => {
  const start = Date.now();
  const requestId = crypto.randomUUID();
  c.header("X-Request-Id", requestId);
  await next();

  const route = matchedRoutes(c).find((item) => item.method !== "ALL")?.path ?? "/api/*";
  const actor = c.get("session")?.login;
  const project = c.get("project")?.id;
  const entry: OperationEntry = {
    requestId,
    time: new Date(start).toISOString(),
    durationMs: Date.now() - start,
    route,
    method: c.req.method,
    status: c.res.status,
    actor,
    project,
    diagnosis: c.get("diagnosis"),
    target: c.get("hostTarget"),
  };
  const { host, number, id, operation } = c.req.param() as Record<string, string | undefined>;
  if (host && hostPattern.test(host)) entry.target = host;
  if (number && /^\d{1,12}$/.test(number)) entry.pull = Number(number);
  if (id && /^\d{1,16}$/.test(id)) entry.run = Number(id);
  if (operation && ["approve", "merge", "cancel"].includes(operation))
    entry.route = route.replace(":operation", operation);

  // Successful GET bodies can contain configuration, credentials or whole job logs.
  // Only inspect the small error envelopes and mutation receipts, selecting known fields.
  if (
    (entry.status >= 400 || c.req.method === "POST") &&
    c.res.headers.get("Content-Type")?.includes("application/json")
  ) {
    const result = await c.res
      .clone()
      .json<Record<string, unknown>>()
      .catch(() => ({}) as Record<string, unknown>);
    if (typeof result.code === "string" && /^[A-Za-z]{1,64}$/.test(result.code))
      entry.code = result.code;
    if (c.error instanceof ConsoleError && c.error.values) {
      // Copy only resource identifiers explicitly attached by our own error handlers.
      const values = Object.entries(c.error.values).filter(([key]) =>
        ["path", "branch", "files"].includes(key),
      );
      if (values.length)
        entry.values = Object.fromEntries(values.map(([key, value]) => [key, value.slice(0, 512)]));
    }
    if (entry.code === "githubPermissions") {
      const parsed = z
        .object({
          permissions: z
            .string()
            .max(600)
            .regex(/^[a-z_= +/]+$/),
        })
        .safeParse(result.values);
      entry.permissions = parsed.data?.permissions;
    }
    if (entry.status === 202 && typeof result.id === "number") entry.run = result.id;
    if (typeof result.number === "number") entry.pull = result.number;
  }
  if (c.res.headers.get("location")?.startsWith("/?auth=")) entry.code = "signInFailed";
  if (entry.status >= 400 || entry.code || entry.diagnosis)
    console.error({ event: "console.operation", ...entry });
  else console.info({ event: "console.operation", ...entry });

  if (!project || !c.env.OPERATIONS || route === "/api/operations") return;
  try {
    const response = await projectLog(c).fetch("https://operations.local/", {
      method: "POST",
      body: JSON.stringify(entry),
    });
    if (!response.ok) throw new Error();
  } catch {
    // Never turn a completed GitHub mutation into a retryable client failure.
    console.error({ event: "console.operation.storageFailure", project, requestId });
  }
};
