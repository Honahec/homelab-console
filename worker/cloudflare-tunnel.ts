import type { Context } from "hono";
import { z } from "zod";
import { ConsoleError } from "./console-error.ts";
import type { Environment } from "./session.ts";
import manifest from "../package.json" with { type: "json" };

declare const __CONSOLE_WORKER_NAME__: string;

const cloudflareApi = "https://api.cloudflare.com/client/v4";
const readerTokenPattern = /^[A-Za-z0-9_-]{32,128}$/;

export function consoleWorkerName(c: Context<Environment>) {
  return (
    c.env.CONSOLE_WORKER_NAME ??
    (typeof __CONSOLE_WORKER_NAME__ === "string" ? __CONSOLE_WORKER_NAME__ : manifest.name)
  );
}

export function hostTunnelNames(projectId: number | string, host: string) {
  const suffix = `${projectId}_${host.toUpperCase().replaceAll("-", "_")}`;
  return {
    bindingName: `HOMELAB_ENV_${suffix}` as `HOMELAB_ENV_${string}`,
    tokenSecretName: `HOMELAB_ENV_TOKEN_${suffix}` as `HOMELAB_ENV_${string}`,
    tunnelName: `homelab-env-${projectId}-${host}`,
    serviceName: `homelab-env-${projectId}-${host}`,
  };
}

export function hasHostTunnelBinding(c: Context<Environment>, host: string) {
  const project = c.get("project");
  const { bindingName, tokenSecretName } = hostTunnelNames(project.id, host);
  const service = c.env[bindingName];
  const token = c.env[tokenSecretName];
  return (
    typeof service === "object" &&
    service !== null &&
    typeof service.fetch === "function" &&
    typeof token === "string" &&
    readerTokenPattern.test(token)
  );
}

const tunnelRecord = z.object({
  id: z.string().min(1),
  name: z.string(),
  token: z.string().optional(),
});

const vpcServiceRecord = z.object({
  service_id: z.string().min(1),
  name: z.string(),
});

const workerBinding = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
}).loose();

const workerSettingsResult = z.object({
  bindings: z.array(workerBinding).optional(),
});

function cloudflareEnvelope<T extends z.ZodTypeAny>(result: T) {
  return z.object({
    success: z.literal(true),
    result,
  });
}

function generateReaderToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function cfRequest<T>(
  apiToken: string,
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
  notFoundCode?: "cloudflareWorkerNotFound",
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiToken}`);
  let response: Response;
  try {
    response = await fetch(`${cloudflareApi}${path}`, {
      ...init,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ConsoleError(
      502,
      "Could not reach the Cloudflare API to configure Tunnel access.",
      "cloudflareTunnelFailed",
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new ConsoleError(
      403,
      "Check the Cloudflare API token permissions and account ID.",
      "cloudflareDenied",
    );
  }
  if (response.status === 404 && notFoundCode) {
    throw new ConsoleError(
      404,
      "Could not find this console Worker in the selected Cloudflare account.",
      notFoundCode,
    );
  }
  if (!response.ok) {
    throw new ConsoleError(
      502,
      "Could not configure Cloudflare Tunnel and Worker bindings.",
      "cloudflareTunnelFailed",
    );
  }
  try {
    return cloudflareEnvelope(schema).parse(await response.json()).result;
  } catch {
    throw new ConsoleError(
      502,
      "Unexpected response from the Cloudflare API.",
      "cloudflareTunnelFailed",
    );
  }
}

export async function provisionCloudflareTunnel(options: {
  accountId: string;
  apiToken: string;
  workerName: string;
  projectId: number | string;
  host: string;
}) {
  const { accountId, apiToken, workerName, projectId, host } = options;
  const names = hostTunnelNames(projectId, host);

  // 1. Find or create remotely-managed Cloudflare Tunnel
  const existingTunnels = await cfRequest(
    apiToken,
    `/accounts/${accountId}/cfd_tunnel?name=${encodeURIComponent(names.tunnelName)}&is_deleted=false`,
    z.array(tunnelRecord),
  );
  const matchedTunnel = existingTunnels.find((item) => item.name === names.tunnelName);
  let tunnelId: string;
  let tunnelToken: string;
  if (matchedTunnel) {
    tunnelId = matchedTunnel.id;
    tunnelToken = await cfRequest(
      apiToken,
      `/accounts/${accountId}/cfd_tunnel/${encodeURIComponent(tunnelId)}/token`,
      z.string().min(32),
    );
  } else {
    const created = await cfRequest(
      apiToken,
      `/accounts/${accountId}/cfd_tunnel`,
      tunnelRecord,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: names.tunnelName, config_src: "cloudflare" }),
      },
    );
    tunnelId = created.id;
    tunnelToken =
      created.token ??
      (await cfRequest(
        apiToken,
        `/accounts/${accountId}/cfd_tunnel/${encodeURIComponent(tunnelId)}/token`,
        z.string().min(32),
      ));
  }

  // 2. Find or create/update HTTP VPC Service targeting 127.0.0.1:9786
  const services = await cfRequest(
    apiToken,
    `/accounts/${accountId}/connectivity/directory/services`,
    z.array(vpcServiceRecord),
  );
  const serviceBody = {
    name: names.serviceName,
    type: "http",
    http_port: 9786,
    host: {
      ipv4: "127.0.0.1",
      network: { tunnel_id: tunnelId },
    },
  };
  const matchedService = services.find((item) => item.name === names.serviceName);
  const service = matchedService
    ? await cfRequest(
        apiToken,
        `/accounts/${accountId}/connectivity/directory/services/${encodeURIComponent(matchedService.service_id)}`,
        vpcServiceRecord,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(serviceBody),
        },
      )
    : await cfRequest(
        apiToken,
        `/accounts/${accountId}/connectivity/directory/services`,
        vpcServiceRecord,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(serviceBody),
        },
      );

  // 3. Attach VPC Service binding while preserving all existing bindings and secrets
  const encodedWorker = encodeURIComponent(workerName);
  const currentSettings = await cfRequest(
    apiToken,
    `/accounts/${accountId}/workers/scripts/${encodedWorker}/settings`,
    workerSettingsResult,
    {},
    "cloudflareWorkerNotFound",
  );
  const preservedBindings = (currentSettings.bindings ?? []).filter(
    (binding) =>
      binding.type !== "secret_text" &&
      binding.type !== "secret_key" &&
      binding.name !== names.bindingName,
  );
  const nextBindings = [
    ...preservedBindings,
    { name: names.bindingName, type: "vpc_service", service_id: service.service_id },
  ];
  const form = new FormData();
  form.set(
    "settings",
    JSON.stringify({
      bindings: nextBindings,
      keep_bindings: ["secret_text", "secret_key"],
    }),
  );
  await cfRequest(
    apiToken,
    `/accounts/${accountId}/workers/scripts/${encodedWorker}/settings`,
    z.unknown(),
    { method: "PATCH", body: form },
    "cloudflareWorkerNotFound",
  );

  // 4. Generate and store the host reader bearer token as a Worker secret
  const readerToken = generateReaderToken();
  await cfRequest(
    apiToken,
    `/accounts/${accountId}/workers/scripts/${encodedWorker}/secrets`,
    z.unknown(),
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: names.tokenSecretName,
        text: readerToken,
        type: "secret_text",
      }),
    },
    "cloudflareWorkerNotFound",
  );

  return {
    ...names,
    tunnelId,
    serviceId: service.service_id,
    readerToken,
    tunnelToken,
  };
}
