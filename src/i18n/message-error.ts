// Keep the key until render so an existing failure follows the language selector.
export class MessageError extends Error {
  readonly key: string;
  readonly values?: Record<string, string>;

  constructor(key: string, fallback = key, values?: Record<string, string>) {
    super(fallback);
    this.key = key;
    this.values = values;
  }
}
