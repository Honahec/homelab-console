import { MessageError } from "@/i18n/message-error";
import Ajv2020 from "ajv/dist/2020";
import schema from "../generated/host-schema.json";
import wasmRuntimeUrl from "../generated/wasm_exec.js?url";

const editorParts = import.meta.glob<string>("../generated/editor.wasm.part-*", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});

export interface Port {
  published: number;
  target: number;
  protocol: string;
  exposure: string;
}

export interface Endpoint {
  service: string;
  port: number;
}
export type Site =
  | { kind: "respond"; response: string }
  | { kind: "proxy"; upstream: Endpoint }
  | { kind: "routes"; routes: { path: string; upstream: Endpoint }[]; fallbackStatus: number };
export type Mount = { target: string; access: string } & (
  | { kind: "bind"; path: string }
  | { kind: "volume"; name: string }
);
export interface Healthcheck {
  test: string[];
  interval: string;
  timeout: string;
  retries: number;
  start_period?: string;
}

export interface Service {
  image: { source: string; target: string };
  compose: {
    env_file?: { path: string }[];
    environment?: Record<string, string>;
    networks?: string[];
    network_mode?: string;
    depends_on?: Record<string, { condition: string }>;
    healthcheck?: Healthcheck;
    mem_limit?: string;
    pids_limit?: number;
    logging: { driver: string; options: { "max-size": string; "max-file": string } };
    cap_add?: string[];
    read_only?: boolean;
  };
  ports?: Port[];
  mounts?: Mount[];
  initialEnv?: Record<string, string>;
  env?: Record<string, string>;
}

export interface Host {
  metadata: {
    name: string;
    lifecycle: string;
    architecture: string;
    bootstrap: string;
    credentials: string;
  };
  restart: string;
  hostEnv: Record<string, string>;
  services: Record<string, Service>;
  networks: Record<string, unknown>;
  caddy: { sites: Record<string, Site> };
  topLevel?: { volumes?: Record<string, unknown> };
}

type EditorRequest =
  | { action: "new-key" }
  | { action: "inspect"; files: Record<string, string> }
  | { action: "format"; source: string }
  | { action: "restore"; source: string; original: string; paths: string[][] }
  | {
      action: "edit";
      source: string;
      path: string[];
      values?: Record<string, unknown>;
      remove?: string[];
    };

type Runtime = {
  importObject: WebAssembly.Imports;
  run(instance: WebAssembly.Instance): Promise<void>;
};
type GoGlobals = typeof globalThis & {
  Go: new () => Runtime;
  homelabCue: (request: string) => string;
};
const runtime = globalThis as GoGlobals;
let ready: Promise<void> | undefined;

async function loadEditor() {
  const [parts] = await Promise.all([
    Promise.all(
      Object.keys(editorParts).sort().map(async (name) => {
        const response = await fetch(editorParts[name]);
        if (!response.ok) throw new MessageError("cue.couldNotLoadTheCueRuntime");
        return response.arrayBuffer();
      }),
    ),
    new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = wasmRuntimeUrl;
      script.onload = () => resolve();
      script.onerror = () => reject(new MessageError("cue.couldNotLoadTheCueTools"));
      document.head.append(script);
    }),
  ]);
  const go = new runtime.Go();
  const binary = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  const { instance } = await WebAssembly.instantiateStreaming(
    new Response(binary, {
      headers: { "Content-Type": "application/wasm" },
    }),
    go.importObject,
  );
  void go.run(instance);
}

export async function cue<T>(request: EditorRequest): Promise<T> {
  ready ??= loadEditor().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  await ready;
  const response = JSON.parse(runtime.homelabCue(JSON.stringify(request))) as {
    error?: string;
    value: T;
  };
  if (response.error) throw new Error(response.error);
  return response.value;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema(schema, "host");
export const validImage = ajv.compile<Service["image"]>({ $ref: "host#/$defs/Image" });
const pinnedImage = new RegExp(schema.$defs.Image.properties.source.pattern);

export function suggestedDeploymentTag(source: string): string {
  const address = source.trim();
  if (!pinnedImage.test(address)) return "";

  const [name, digest] = address.split("@sha256:");
  if (digest) {
    // Strip an optional source tag while keeping the registry port.
    const repository = name.replace(/:[^/:]+$/, "");
    return repository + ":sha256-" + digest;
  }
  return name.replace(/:sha-([0-9a-f]+)$/, ":deploy-sha-$1");
}

export const validPort = ajv.compile<Port>({ $ref: "host#/$defs/PortBinding" });
export const logSizePattern = schema.$defs.Logging.properties.options.properties["max-size"].pattern;

export const options = {
  restart: schema.$defs.RestartPolicy.enum,
  network: schema.$defs.NetworkName.enum,
  protocols: schema.$defs.PortBinding.properties.protocol.enum,
  exposure: schema.$defs.PortBinding.properties.exposure.enum,
  bootstrap: schema.$defs.BootstrapProfile.enum,
  site: schema.$defs.Site.anyOf.map((choice) => choice.properties.kind.const),
  mount: schema.$defs.Mount.anyOf.map((choice) => choice.properties.kind.const),
  access: schema.$defs.MountAccess.enum,
  dependency: schema.$defs.DependencyCondition.enum,
  health: schema.$defs.Healthcheck.properties.test.anyOf.flatMap((choice) =>
    choice.prefixItems.flatMap((field) => field.const ?? []),
  ),
  networkMode: schema.$defs.NetworkMode.enum,
  capability: schema.$defs.Capability.enum,
};
