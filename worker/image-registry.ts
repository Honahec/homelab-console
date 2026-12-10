import { ConsoleError } from "./console-error.ts";

const pathComponent = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/;
export const imageDigestPattern = /^sha256:[0-9a-f]{64}$/;
const manifestTypes = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

function resolutionError(message = "Could not resolve the image digest.") {
  return new ConsoleError(502, message, "imageRegistryUnavailable");
}

function checkResponse(response: Response, ghcr: boolean) {
  if ([401, 403, 404].includes(response.status))
    throw new ConsoleError(
      422,
      "The image or tag is unavailable.",
      ghcr ? "ghcrImageUnavailable" : "publicImageUnavailable",
    );
  if (response.status === 429)
    throw new ConsoleError(429, "The registry rate limit was reached.", "imageRegistryRateLimit");
  if (!response.ok) throw resolutionError();
}

export function latestImageReference(source: string) {
  const name = source.slice(0, -":latest".length);
  const parts = name.split("/");
  const ghcr = parts[0] === "ghcr.io" && parts.length > 1;
  if (parts.length > 1) {
    const first = parts[0];
    if (ghcr || first === "docker.io" || first === "index.docker.io") parts.shift();
    else if (first.includes(".") || first.includes(":") || first === "localhost")
      throw new ConsoleError(400, "Unsupported registry for latest.", "unsupportedImageRegistry");
  }
  if (
    !source.endsWith(":latest") ||
    name.length > 255 ||
    parts.some((part) => !pathComponent.test(part)) ||
    (ghcr && parts.length < 2)
  )
    throw new ConsoleError(400, "Invalid image reference.", "invalidFields");
  if (!ghcr && parts.length === 1) parts.unshift("library");
  return { name, repository: parts.join("/"), ghcr };
}

type RegistryCredentials = { username?: string; token?: string };

export async function resolveLatestImage(
  source: string,
  request = fetch,
  dockerHub: RegistryCredentials = {},
  ghcrCredentials: RegistryCredentials = {},
): Promise<string> {
  const { name, repository, ghcr } = latestImageReference(source);
  const { username, token: pat } = ghcr ? ghcrCredentials : dockerHub;
  const registry = ghcr ? "ghcr.io" : "registry-1.docker.io";
  const tokenUrl = new URL(ghcr ? "https://ghcr.io/token" : "https://auth.docker.io/token");
  tokenUrl.searchParams.set("service", ghcr ? "ghcr.io" : "registry.docker.io");
  tokenUrl.searchParams.set("scope", "repository:" + repository + ":pull");
  try {
    const options = {
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    } as const;
    let authorization: string | undefined;
    if (pat) {
      if (!username) throw resolutionError(ghcr
        ? "Set GHCR_USERNAME to use GHCR_TOKEN."
        : "Set DOCKERHUB_USERNAME to use DOCKERHUB_TOKEN.");
      authorization = "Basic " + btoa(`${username}:${pat}`);
    }
    const auth = await request(tokenUrl.href, {
      ...options,
      headers: authorization ? { Authorization: authorization } : undefined,
    });
    if (!ghcr && authorization && (auth.status === 401 || auth.status === 403)) {
      throw resolutionError("Docker Hub rejected the configured credentials.");
    }
    checkResponse(auth, ghcr);
    const { token } = await auth.json<{ token?: string }>();
    if (typeof token !== "string" || !token) throw resolutionError();
    const manifest = await request(
      "https://" + registry + "/v2/" + repository + "/manifests/latest",
      {
        ...options,
        method: "HEAD",
        headers: { Accept: manifestTypes, Authorization: "Bearer " + token },
      },
    );
    checkResponse(manifest, ghcr);
    const digest = manifest.headers.get("Docker-Content-Digest");
    if (!digest || !imageDigestPattern.test(digest)) throw resolutionError();
    return name + "@" + digest;
  } catch (error) {
    if (error instanceof ConsoleError) throw error;
    throw resolutionError();
  }
}
