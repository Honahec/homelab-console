// Early releases have no language headings. Keep their original notes available.
export function releaseNotes(notes: string, language: string): string {
  const sections = notes.split(/^### (English|中文)[ \t]*\r?$/m);
  const heading = language === "zh-CN" ? "中文" : "English";
  const index = sections.indexOf(heading);
  return (index >= 0 ? sections[index + 1] : sections[0].trim() || sections[2] || notes).trim();
}
