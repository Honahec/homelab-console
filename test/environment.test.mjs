import assert from "node:assert/strict";
import { test } from "node:test";
import { serviceEnvironment } from "../src/lib/environment-sources.ts";

test("service environment follows declared files and Compose precedence without exposing values", () => {
  const envFile = (name) => ({ path: "/srv/homelab/env/" + name + ".env" });
  const host = {
    hostEnv: { USER: "example", PASS: "", IGNORED: "" },
    services: {
      web: {
        env: { TOKEN: "private-marker", STATIC: "", URL: "" },
        compose: {
          env_file: [envFile("db"), envFile("web")],
          environment: {
            STATIC: "$$IGNORED private-marker",
            URL: "${USER:-${PASS}}:$PASS/${EXTERNAL:?private-marker}",
          },
        },
      },
      db: { env: { TOKEN: "", OTHER: "" }, compose: { env_file: [envFile("db")] } },
    },
  };
  assert.deepEqual(Object.fromEntries(serviceEnvironment(host, "node", "web")), {
    TOKEN: [{ key: "TOKEN", file: "web" }],
    OTHER: [{ key: "OTHER", file: "db" }],
    STATIC: [],
    URL: [
      { key: "USER", file: "node" },
      { key: "PASS", file: "node" },
      { key: "EXTERNAL", file: undefined },
    ],
  });
});
