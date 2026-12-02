import { MessageError } from "../i18n/message-error.ts";

export const environmentName = /^[A-Z][A-Z0-9_]{0,127}$/;

export function validateInitialValue(value: string) {
  if (/[\0\r\n]/.test(value) || new TextEncoder().encode(value).length > 8192)
    throw new MessageError("environment.invalidValue");
}

export function parseEnvironmentPaste(text: string) {
  const entries = new Map<string, string>();
  for (const [index, line] of text.split(/\r\n|[\r\n]/).entries()) {
    const content = line.trim();
    if (!content || content.startsWith("#")) continue;

    const invalidLine = () =>
      new MessageError("environment.invalidPasteLine", undefined, { line: String(index + 1) });
    const assignment = /^(?:export\s+)?([^\s=]+)\s*=\s*(.*)$/u.exec(content);
    if (!assignment || !environmentName.test(assignment[1])) throw invalidLine();
    const [, name, raw] = assignment;
    if (entries.has(name)) throw new MessageError("environment.duplicateName", undefined, { name });

    let value: string;
    if (raw.startsWith('"') || raw.startsWith("'")) {
      const quoted = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*(?:#.*)?$/u.exec(raw);
      if (!quoted) throw invalidLine();
      value =
        quoted[1] !== undefined
          ? quoted[1].replace(/\\(["\\])/g, "$1")
          : quoted[2].replace(/\\'/g, "'");
    } else {
      value = raw.split("#", 1)[0].trimEnd();
    }
    validateInitialValue(value);
    entries.set(name, value);
  }
  return entries;
}
