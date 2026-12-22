/**
 * Splits a TCP byte stream into top-level JSON objects. GSPro writes bare
 * objects with no delimiter, so one read can hold several replies — or half
 * of one. Braces inside strings are ignored; anything between objects
 * (whitespace, stray bytes) is skipped.
 */
export interface JsonStreamResult {
  values: unknown[];
  /** Raw text of complete objects that failed to parse. */
  malformed: string[];
}

/** A peer that never closes an object must not grow the buffer forever. */
const MAX_BUFFER_CHARS = 64 * 1024;

export class JsonObjectStream {
  private readonly decoder = new TextDecoder();
  private buffer = '';

  push(chunk: Uint8Array): JsonStreamResult {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    const values: unknown[] = [];
    const malformed: string[] = [];

    let depth = 0;
    let inString = false;
    let escaped = false;
    let start = -1;
    let consumed = 0;

    for (let i = 0; i < this.buffer.length; i++) {
      const ch = this.buffer[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"' && depth > 0) {
        inString = true;
      } else if (ch === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === '}' && depth > 0) {
        depth--;
        if (depth === 0) {
          const text = this.buffer.slice(start, i + 1);
          try {
            values.push(JSON.parse(text));
          } catch {
            malformed.push(text);
          }
          consumed = i + 1;
        }
      } else if (depth === 0) {
        consumed = i + 1; // junk between objects
      }
    }

    this.buffer = this.buffer.slice(consumed);
    if (this.buffer.length > MAX_BUFFER_CHARS) {
      malformed.push(this.buffer.slice(0, 200));
      this.buffer = '';
    }
    return { values, malformed };
  }
}
