import type { Host } from "./cue";

// Match the files authorized by outputs[host].envFiles in the Starter.
export function environmentFiles(host: Host, hostId: string) {
  const files = new Map<string, string[]>();
  for (const [name, service] of Object.entries(host.services)) {
    if (
      name !== hostId &&
      service.env &&
      service.compose.env_file?.some(({ path }) => path === "/srv/homelab/env/" + name + ".env")
    )
      files.set(name, Object.keys(service.env));
  }
  if (Object.keys(host.hostEnv).length) files.set(hostId, Object.keys(host.hostEnv));
  return files;
}

export interface EnvironmentSource {
  key: string;
  file?: string;
}

// Scan substitutions without evaluating defaults or returning any part of a value.
// Match $$ first so escaped dollars are never treated as host bindings.
function hostReferences(expression: string): string[] {
  const tokens = /\$\$|\$\{([A-Za-z_][A-Za-z_0-9]*)(?=\}|:?[-+?])|\$([A-Za-z_][A-Za-z_0-9]*)/g;
  const keys = new Set<string>();
  for (const match of expression.matchAll(tokens)) {
    const key = match[1] ?? match[2];
    if (key) keys.add(key);
  }
  return [...keys];
}

export function serviceEnvironment(
  host: Host,
  hostId: string,
  serviceId: string,
  files = environmentFiles(host, hostId),
) {
  const service = host.services[serviceId];
  const variables = new Map<string, EnvironmentSource[]>();
  // Compose uses the last env_file declaring a key, then applies inline environment.
  for (const { path } of service.compose.env_file ?? []) {
    const file = path.slice("/srv/homelab/env/".length, -".env".length);
    for (const key of files.get(file) ?? []) variables.set(key, [{ key, file }]);
  }
  for (const [name, expression] of Object.entries(service.compose.environment ?? {})) {
    variables.set(
      name,
      hostReferences(expression).map((key) => ({
        key,
        file: Object.hasOwn(host.hostEnv, key) ? hostId : undefined,
      })),
    );
  }
  return variables;
}

function referencesHostKey(value: unknown, key: string): boolean {
  if (typeof value === "string") return hostReferences(value).includes(key);
  return (
    value !== null &&
    typeof value === "object" &&
    Object.values(value).some((child) => referencesHostKey(child, key))
  );
}

export function servicesUsingHostKey(host: Host, hostId: string, key: string): string[] {
  const files = environmentFiles(host, hostId);
  return Object.keys(host.services)
    .filter((name) => {
      const service = host.services[name];
      // Compose interpolates values in commands, health checks and mount paths too.
      if (referencesHostKey(service.compose, key) || referencesHostKey(service.mounts, key))
        return true;
      // A service can also load the host env file directly. Respect subsequent overrides.
      const binding = serviceEnvironment(host, hostId, name, files).get(key);
      return binding?.some((source) => source.file === hostId && source.key === key);
    })
    .sort();
}
