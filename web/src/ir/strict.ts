// Strict checks for files people can open. They match the C++ loader, which refuses what it does not understand.
export const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Half of a surrogate pair cannot be written as UTF-8. TextEncoder would quietly replace it,
 * while the C++ loader refuses the file, so names must not contain one.
 */
export const wellFormed = (text: string) => !/[\uD800-\uDFFF]/u.test(text);

/** Text that is not UTF-8. Browsers would quietly replace the bad bytes, changing names; the C++ loader refuses them. */
export class NotUtf8Error extends Error {}
export function decodeUtf8(bytes: Uint8Array, what: string): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new NotUtf8Error(`${what} is not valid UTF-8 text.`); }
}

export function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function onlyFields(value: Record<string, unknown>, fields: readonly string[], label: string) {
  for (const field of Object.keys(value)) requireValid(fields.includes(field), `${label}: unknown field ${field}.`);
}

/**
 * JSON.parse keeps the last of two equal keys without a word. Takes text that JSON.parse has accepted,
 * in which only a key is followed by a colon. Keys are compared decoded, so "a" equals "\u0061".
 */
export function rejectDuplicateKeys(json: string) {
  const open: (Set<string> | null)[] = [];
  for (const [token, colon] of json.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?|[{}[\]]/g)) {
    if (token === '{') open.push(new Set());
    else if (token === '[') open.push(null);
    else if (token === '}' || token === ']') open.pop();
    else if (colon) {
      const key = JSON.parse(token.slice(0, -colon.length)) as string;
      const keys = open.at(-1)!;
      requireValid(!keys.has(key), `Duplicate field: ${key}.`);
      keys.add(key);
    }
  }
}
