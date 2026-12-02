export interface DeploymentLog {
  log: string;
  truncated: boolean;
  stepOnly: boolean;
  reason?: string;
  evidence?: string;
}

// GitHub timestamps each line before adding runner annotations or ANSI styling.
export function logLine(raw: string) {
  /* oxlint-disable no-control-regex -- Strip terminal formatting and non-printable controls. */
  const clean = raw
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  /* oxlint-enable no-control-regex */
  const [, timestamp = "", output] = /^(?:(\d{4}-\d\d-\d\dT[\d:.]+Z) )?([\s\S]*)$/u.exec(clean)!;
  const marker =
    /^(?:##\[(error|warning|group|endgroup|command|debug)\]|::(error|warning)(?: [^:]*)?::)/i.exec(
      output,
    );
  return {
    timestamp,
    kind: (marker?.[1] ?? marker?.[2])?.toLowerCase(),
    text: output.slice(marker?.[0].length ?? 0),
  };
}


export type DeploymentOutcome =
  | "verified"
  | "missing_env"
  | "partial"
  | "superseded"
  | "no_targets"
  | "workflow_complete";
