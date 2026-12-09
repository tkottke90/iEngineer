import type { EditorResult } from '../editor-api.js';

/** Unwrap an action call: `{ ok: true, data }` or a user-facing error string. */
export function unwrap<T>(
  r: { ok: true; data: unknown } | { ok: false; error: Error },
): EditorResult<T> {
  if (!r.ok) return { ok: false, code: 'request', error: r.error.message };
  return (
    (r.data as EditorResult<T> | undefined) ?? {
      ok: false,
      code: 'request',
      error: 'Empty response',
    }
  );
}
