import { isMetricError } from './types.js';

/** What a page action returns: data, or the error with its field-level problems. */
export type MetricActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; errors: Record<string, string> };

/** Typed metric errors and a database that is down become a result; anything else is a bug and throws. */
export async function runMetricAction<T>(fn: () => Promise<T>): Promise<MetricActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (isMetricError(err))
      return { ok: false, code: err.code, error: err.message, errors: err.errors };
    const code = (err as { code?: string }).code ?? '';
    if (/^(08|57P|53|ECONN|ETIMEDOUT|ENOTFOUND)/.test(code)) {
      return {
        ok: false,
        code: 'unavailable',
        error: 'The database is not reachable.',
        errors: {},
      };
    }
    throw err;
  }
}
