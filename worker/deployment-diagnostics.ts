// Match emitted diagnostics on complete lines. Actions also echoes shell source
// (including unused error branches), so a substring match can invent a failure.
export function deploymentFailure(log: string) {
  for (const raw of log.split(/\r?\n/)) {
    const line = raw
      .replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s+/, "")
      .replace(/^(?:##\[error\]|::error::)/, "");
    if (line === "SSH host key fingerprint does not match") return "sshFingerprint";
    if (line === "The managed host requires a pinned SSH fingerprint")
      return "sshFingerprintMissing";
    if (line === "Invalid SSH host" || line === "Invalid SSH port") return "sshAddress";
    if (line === "No GHCR credential is available.") return "ghcrCredentials";
    if (line === "The requested commit is no longer on main. Refresh the deployment console.")
      return "revisionChanged";
    if (/^insufficient disk space: \d+ KiB available, need \d+ KiB$/.test(line)) return "diskSpace";
    if (/^[^\s]+@[^\s]+: Permission denied \(publickey(?:,[a-z-]+)*\)\.$/.test(line))
      return "sshKeyRejected";
  }
}
