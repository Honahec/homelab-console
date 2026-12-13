import Ajv2020 from "ajv/dist/2020";
import schema from "../generated/host-schema.json";
export { cue } from "./cue-client";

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
    imageDelivery?: string;
    imageProxy?: string;
  };
  restart: string;
  hostEnv: Record<string, string>;
  services: Record<string, Service>;
  networks: Record<string, unknown>;
  caddy: { sites: Record<string, Site> };
  topLevel?: { volumes?: Record<string, unknown> };
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema(schema, "host");
export const validImage = ajv.compile<Service["image"]>({ $ref: "host#/$defs/Image" });
const pinnedImage = new RegExp(schema.$defs.Image.properties.source.pattern);

export function suggestedDeploymentTag(source: string): string {
  const address = source.trim();
  if (!pinnedImage.test(address)) return "";

  const reference = address.slice(address.lastIndexOf("/") + 1);
  const [name] = reference.split(/[:@]/, 1);
  const hash = reference.slice(reference.lastIndexOf(":") + 1).replace(/^sha-/, "");
  return name ? `homelab/${name}:sha-${hash.slice(0, 12)}` : "";
}

export const validPort = ajv.compile<Port>({ $ref: "host#/$defs/PortBinding" });
export const logSizePattern = schema.$defs.Logging.properties.options.properties["max-size"].pattern;
export const volumeNamePattern = new RegExp(schema.$defs.ServiceName.pattern);
export const imageProxyPattern = new RegExp(schema.$defs.ImageProxy.pattern);

export const options = {
  restart: schema.$defs.RestartPolicy.enum,
  network: schema.$defs.NetworkName.enum,
  protocols: schema.$defs.PortBinding.properties.protocol.enum,
  exposure: schema.$defs.PortBinding.properties.exposure.enum,
  bootstrap: schema.$defs.BootstrapProfile.enum,
  imageDelivery: schema.$defs.ImageDelivery.enum,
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
