import { logLine } from "../shared/deployment-log.ts";

// Match emitted diagnostics, including common Docker and OpenSSH messages.
// The runner echoes shell source in a group before the command actually runs.
const causes: [RegExp, string][] = [
  [/^SSH host key fingerprint does not match$/, "sshFingerprint"],
  [/^The managed host requires a pinned SSH fingerprint$/, "sshFingerprintMissing"],
  [/^Invalid SSH (?:host|port)$/, "sshAddress"],
  [/^No GHCR credential is available\.$/, "ghcrCredentials"],
  [
    /^The requested commit is no longer on main\. Refresh the deployment console\.$/,
    "revisionChanged",
  ],
  [/^insufficient disk space: \d+ KiB available, need \d+ KiB$/, "diskSpace"],
  [/^\S+@\S+: Permission denied \(publickey(?:,[a-z-]+)*\)\.$/, "sshKeyRejected"],
  [
    /^ssh: connect to host \S+ port \d+: (?:Connection timed out|No route to host|Network is unreachable)$/i,
    "sshUnreachable",
  ],
  [/^ssh: connect to host \S+ port \d+: Connection refused$/i, "sshRefused"],
  [/^ssh: Could not resolve hostname \S+: /i, "sshDns"],
  [
    /^(?:Error response from daemon: |failed to register layer: |write \/|tar: ).*no space left on device/i,
    "diskFull",
  ],
  [
    /^(?:Error response from daemon: |failed to (?:pull|resolve) (?:image|reference) ).*(?:unauthorized|pull access denied|denied:|authentication required)/i,
    "imageAccess",
  ],
  [
    /^(?:Error response from daemon: |failed to (?:pull|resolve) (?:image|reference) ).*(?:manifest unknown|manifest for .+ not found|no matching manifest)/i,
    "imageManifest",
  ],
  [
    /^Error response from daemon: .*(?:port is already allocated|address already in use)/i,
    "portInUse",
  ],
  [/^(?:dependency failed to start: )?container \S+ is unhealthy$/i, "containerUnhealthy"],
  [
    /^(?:environment file must have mode 600: |environment file must be a regular file with mode 0600$)/,
    "envPermissions",
  ],
  [/^decrypt initial value for [\w.-]+\/[\w.-]+: /, "envDecrypt"],
];

export function diagnoseDeployment(log: string, conclusion: string | null) {
  if (conclusion !== "failure" && conclusion !== "timed_out") return {};
  let evidence: string | undefined;
  let containerDetail: string | undefined;
  let matchedReason: string | undefined;
  let matchedEvidence: string | undefined;
  let inCommand = false;
  for (const raw of log.split(/\r?\n/)) {
    const { kind, text } = logLine(raw);
    if (kind === "group") inCommand = /^Run(?: |$)/.test(text);
    if (kind === "endgroup") inCommand = false;
    if (inCommand || (kind && kind !== "error")) continue;
    if (kind === "error" && /^container \S+ \(.+\): .+/.test(text)) {
      containerDetail ??= text.slice(0, 512);
    }
    if (!matchedReason) {
      const match = causes.find(([pattern]) => pattern.test(text));
      if (match) {
        matchedReason = match[1];
        matchedEvidence = text.slice(0, 512);
      }
    }
    if (
      (kind === "error" || /^(?:fatal|error): /i.test(text)) &&
      !/^Process completed with exit code \d+\.?$/.test(text)
    )
      evidence ??= text.slice(0, 512);
  }
  if (matchedReason) {
    const finalEvidence =
      matchedReason === "containerUnhealthy" && containerDetail ? containerDetail : matchedEvidence;
    return { reason: matchedReason, evidence: finalEvidence };
  }
  return {
    reason: conclusion === "timed_out" ? "deploymentTimeout" : "deploymentFailed",
    evidence: containerDetail ?? evidence,
  };
}
