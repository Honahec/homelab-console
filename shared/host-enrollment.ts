const marker = /^\/\/ homelab-enrollment: ([a-f0-9]{40})(?:\r?\n|$)/;

export function hostEnrollment(source?: string) {
  return source?.match(marker)?.[1];
}

export function withHostEnrollment(source: string, enrollment?: string) {
  const body = source.replace(marker, "").replace(/^\r?\n(?=package\b)/, "");
  return enrollment ? "// homelab-enrollment: " + enrollment + "\n\n" + body : body;
}
