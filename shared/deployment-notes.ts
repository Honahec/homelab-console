// One machine-readable field per bilingual release entry.
export function deploymentNotes(notes: string) {
  const field = /^<!-- private-deployment-files: (true|false) -->\r?$/m;
  const value = notes.match(field)?.[1];
  return {
    changed: value === undefined ? undefined : value === "true",
    notes: notes.replace(field, "").trim(),
  };
}

// The changelog is newest first. Console-only releases keep the last deployment version.
export function privateDeploymentVersion(changelog: string, release: string) {
  for (const section of changelog.split(/^## /m).slice(1)) {
    const [tag, ...lines] = section.trim().split(/\r?\n/);
    if (/^v\d+\.\d+\.\d+$/.test(tag) && deploymentNotes(lines.join("\n")).changed)
      return tag;
  }
  // Original release notes predate deployment metadata.
  return release;
}

export function privateFilePath(source: string, legacy: boolean) {
  if (!source.startsWith("starter/")) return;
  const path = source.slice(8).replace(/^workflows(?=\/|$)/, ".github/workflows");
  if (["README.md", "LICENSE", ".gitignore"].includes(path)) return;
  if (
    path.startsWith("config/") &&
    path !== "config/00-package.cue" &&
    !(legacy && ["config/schema.cue", "config/outputs.cue"].includes(path))
  )
    return;
  return path;
}
