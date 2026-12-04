import type { Context } from "hono";
import type { Environment } from "./session.ts";

export async function openProjectCache(c: Context<Environment>) {
  if (typeof caches === "undefined") return;
  const cache = await caches.open("homelab-project").catch(() => undefined);
  if (!cache) return;

  const prefix = new URL("/.homelab-cache/v1/" + c.get("project").id + "/", c.req.url).href;
  return {
    match(key: string) {
      return cache.match(prefix + key).catch(() => undefined);
    },
    async put(key: string, body: BodyInit, maxAge: number) {
      await cache.put(prefix + key, new Response(body, {
        headers: { "Cache-Control": "max-age=" + maxAge },
      })).catch(() => undefined);
    },
  };
}
