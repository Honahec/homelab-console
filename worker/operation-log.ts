import type { MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { z } from "zod";
import type { OperationEntry } from "../shared/operation-log.ts";
import { hostPattern } from "./github.ts";
import { ConsoleError } from "./console-error.ts";
import type { Environment } from "./session.ts";

export const recordOperation: MiddlewareHandler<Environment> = async (c, next) => {
  const start = Date.now();
  const requestId = crypto.randomUUID();
  c.header("X-Request-Id", requestId);
  await next();

  const route = matchedRoutes(c).find((item) => item.method !== "ALL")?.path ?? "/api/*";
  if (c.res.ok && (route === "/api/operations" || route === "/api/operations/:requestId/trace")) return;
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
};
