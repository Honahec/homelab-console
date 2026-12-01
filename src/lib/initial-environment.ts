import { api } from "./api";
import { sealEnvironment } from "./credentials";
import { serviceEnvironment } from "./environment-sources";
import type { Host, Service } from "./cue";
import { MessageError } from "../i18n/message-error";

export function isOfficialPostgres(source: string) {
  return /^(?:(?:docker\.io\/)?library\/|docker\.io\/)?postgres(?:@|:|$)/.test(source.trim());
}

export function validateInitialValue(value: string) {
  if (/[\0\r\n]/.test(value) || new TextEncoder().encode(value).length > 8192)
    throw new MessageError("environment.invalidValue");
}

export function serviceEnvFiles(serviceId: string, service?: Service) {
  const path = "/srv/homelab/env/" + serviceId + ".env";
  const files = service?.compose.env_file ?? [];
  return files.some((item) => item.path === path)
    ? files
    : [...files, { path, required: false, format: "raw" }];
}

export async function readInitialEnvironment(
  form: FormData,
  hostId: string,
  serviceId: string,
  host: Host,
) {
  const names = form.getAll("envName").map((name) => String(name).trim());
  if (!names.length) return undefined;
  if (serviceId === hostId || serviceId.length > 64)
    throw new MessageError("environment.invalidServiceFile");
  const service = host.services[serviceId];
  const existing = service ? serviceEnvironment(host, hostId, serviceId) : new Map();
  const values = form.getAll("envValue").map(String);
  for (const [index, name] of names.entries()) {
    if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(name)) throw new MessageError("environment.invalidName");
    if (
      names.indexOf(name) !== index ||
      existing.has(name) ||
      Object.hasOwn(service?.env ?? {}, name)
    )
      throw new MessageError("environment.duplicateName", undefined, { name });
    validateInitialValue(values[index]);
  }
  const { ready, recipient } = await api<{ ready: boolean; recipient?: string }>("hosts/" + hostId);
  if (!ready || !recipient) throw new MessageError("environment.missingRecipient");
  return Object.fromEntries(
    await Promise.all(
      names.map(async (key, index) => [
        key,
        await sealEnvironment(recipient, {
          host: hostId,
          file: serviceId,
          key,
          value: values[index],
        }),
      ]),
    ),
  );
}
