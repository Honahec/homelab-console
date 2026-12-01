import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type messages from "../src/i18n/en.json";

export class ConsoleError extends HTTPException {
  readonly code: keyof typeof messages.errors;
  readonly values?: Record<string, string>;

  constructor(
    status: ContentfulStatusCode,
    message: string,
    code: keyof typeof messages.errors,
    values?: Record<string, string>,
  ) {
    super(status, { message });
    this.code = code;
    this.values = values;
  }
}
