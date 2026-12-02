import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEnvironmentPaste } from "../src/lib/dotenv.ts";
import { serviceEnvironment, servicesUsingHostKey } from "../src/lib/environment-sources.ts";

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

test("host-key impact includes Compose substitutions and effective host env bindings once per service", () => {
  const env_file = [{ path: "/srv/homelab/env/demo.env" }];
  const services = {
    worker: { compose: { command: ["run", "$PASS"], healthcheck: { test: ["CMD", "$PASS"] } } },
    web: { compose: { environment: { URL: "${USER:-${PASS}}" } } },
    direct: { compose: { env_file } },
    shadowed: { compose: { env_file, environment: { PASS: "fixed" } } },
    escaped: { compose: { command: "$$PASS" } },
    unrelated: { compose: { environment: { PASSWORD: "$PASSWORD" } } },
    mount: { compose: {}, mounts: [{ kind: "bind", path: "/data/${PASS}", target: "/db" }] },
    other: {
      env: { PASS: "" },
      compose: { env_file: [...env_file, { path: "/srv/homelab/env/other.env" }] },
    },
  };
  const host = { hostEnv: { PASS: "", USER: "" }, services };
  assert.deepEqual(servicesUsingHostKey(host, "demo", "PASS"), [
    "direct",
    "mount",
    "web",
    "worker",
  ]);
  assert.deepEqual(servicesUsingHostKey(host, "demo", "USER"), [
    "direct",
    "other",
    "shadowed",
    "web",
  ]);
});

test("dotenv paste preserves empty and quoted values, equals signs and literal references", () => {
  const entries = parseEnvironmentPaste([
    "\uFEFF# example", "", "export TOKEN = '  example=#123  ' # comment",
    'ORIGIN="https://example.com?a=b#ok"', "EMPTY=", "COPY=${TOKEN} # literal",
  ].join("\r\n"));
  assert.deepEqual([...entries], [
    ["TOKEN", "  example=#123  "], ["ORIGIN", "https://example.com?a=b#ok"],
    ["EMPTY", ""], ["COPY", "${TOKEN}"],
  ]);
});

test("dotenv paste rejects malformed lines, repeated keys and unsupported values", () => {
  for (const line of ["NO_ASSIGNMENT", "1NAME=x", 'NAME="missing', 'NAME="a" extra', "lowercase=x"]) {
    assert.throws(() => parseEnvironmentPaste("GOOD=example\n" + line), {
      key: "environment.invalidPasteLine", values: { line: "2" },
    });
  }
  assert.throws(() => parseEnvironmentPaste("A=one\nA=two"), { key: "environment.duplicateName" });
  assert.throws(() => parseEnvironmentPaste("A=" + "中".repeat(2731)), { key: "environment.invalidValue" });
});
