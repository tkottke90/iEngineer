/**
 * A raw stream entry as ioredis returns it: `[id, [field, value, field, value, ...]]`. The field list is null for a
 * pending entry whose message the stream has since trimmed.
 */
export type RawStreamEntry = [id: string, fields: string[] | null];

export interface StreamEntry {
  id: string;
  /** A JSON string, whichever encoding the entry used on the wire. */
  payload: string;
}

/**
 * Coerces a field-per-column value (always a string on the wire) back to its JSON type: numbers, booleans, arrays
 * like "[1,3,2,4]", or the raw string. An empty value (iRacing "Unavailable") becomes null.
 */
export function coerceFieldValue(value: string): unknown {
  if (value === '') return null;

  if (value.startsWith('[') && value.endsWith(']')) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);

  return value;
}

/**
 * Normalizes both wire encodings (Docs/Specs/contracts/redis-streams.md) to a JSON payload: event streams carry a
 * single `payload` JSON field, telemetry streams carry one field per SDK variable. Entries whose message was trimmed
 * have no payload and are left out.
 */
export function parseEntries(raw: RawStreamEntry[]): StreamEntry[] {
  return raw.flatMap(([id, fields]) => {
    if (!fields) return [];

    // Field names sit at even indexes; "payload" at an odd one is some field's value.
    const idx = fields.findIndex((name, i) => i % 2 === 0 && name === 'payload');
    if (idx !== -1) {
      return [{ id, payload: fields[idx + 1] ?? '' }];
    }

    const obj: Record<string, unknown> = {};
    for (let i = 0; i + 1 < fields.length; i += 2) {
      obj[fields[i]] = coerceFieldValue(fields[i + 1]);
    }

    return [{ id, payload: JSON.stringify(obj) }];
  });
}

/** The Unix ms a stream id was created at (`<ms>-<seq>`), or null for a malformed id. */
export function entryTimestamp(id: string): number | null {
  const head = id.split('-')[0];
  const ms = Number(head);
  return /^\d+$/.test(head) && Number.isSafeInteger(ms) ? ms : null;
}

/** The `client_id` of an event payload, or '' when it has none. */
export function payloadClient(payload: string): string {
  try {
    const id = (JSON.parse(payload) as { client_id?: unknown }).client_id;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}
