import { ConsoleError } from "./console-error.ts";

// Keep only repository permission names and levels. Semicolons separate alternatives.
function acceptedPermissions(value?: string) {
  if (!value || value.length > 400) return;
  const groups = value.split(";").map((group) => group.split(",").map((item) => item.trim()));
  if (groups.every((group) => group.every((item) => /^[a-z_]+=(read|write|admin)$/.test(item))))
    return groups.map((group) => group.join(" + ")).join(" / ");
}

export function githubDenial(status: number, headers: Headers, message: string, hint?: string) {
  if (
    (status === 403 || status === 429) &&
    (status === 429 ||
      headers.get("x-ratelimit-remaining") === "0" ||
      headers.has("retry-after") ||
      /(?:primary|secondary|API) rate limit/i.test(message))
  )
    return new ConsoleError(429, "GitHub rate limit reached. Retry later.", "githubRateLimit");
  if (status !== 403) return;
  if (/without .*workflows.*permission/i.test(message))
    return new ConsoleError(
      403,
      "GitHub requires write access to workflows.",
      "githubPermissions",
      { permissions: "workflows=write" },
    );
  const permissions =
    acceptedPermissions(headers.get("x-accepted-github-permissions") ?? undefined) ?? hint;
  if (permissions)
    return new ConsoleError(
      403,
      "Check GitHub repository access and permissions: " + permissions,
      "githubPermissions",
      { permissions },
    );
}

// Fallback for endpoints used by the console when GitHub omits the permissions header.
export function endpointPermission(method: string, path: string) {
  const suffix = path.split("/repos/{owner}/{repo}")[1];
  const level = method === "GET" ? "read" : "write";
  if (
    path === "/user/repos" ||
    suffix === "/environments/{environment_name}" ||
    suffix?.endsWith("/rename")
  )
    return "administration=write";
  if (suffix === "") return "metadata=read";
  if (!suffix) return;
  if (suffix.startsWith("/environments/")) return "environments=" + level;
  if (suffix.startsWith("/actions/secrets")) return "secrets=" + level;
  if (suffix.startsWith("/actions/variables")) return "variables=" + level;
  if (suffix.startsWith("/actions/")) return "actions=" + level;
  if (suffix.endsWith("/check-runs")) return "checks=read";
  if (suffix.endsWith("/merge")) return "contents=write";
  if (suffix.includes("/pulls")) return "pull_requests=" + level;
  if (/^\/(git|contents|commits)\//.test(suffix)) return "contents=" + level;
}
