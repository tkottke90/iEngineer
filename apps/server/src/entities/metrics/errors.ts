import { MetricError, isMetricError } from '../../types/metrics.js';

/** The database cannot be reached: a connection, admin-shutdown or resource SQLSTATE, a socket error, or the pool's timeout. */
export function isUnavailable(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  if (e.code && /^(08|57P|53)/.test(e.code)) return true;
  if (e.code && /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)/.test(e.code)) return true;
  return /timeout exceeded when trying to connect|Connection terminated/i.test(e.message ?? '');
}

/** A database outage becomes `MetricError('unavailable')` (503); a MetricError or any other error is returned as is. */
export function toMetricError(err: unknown): unknown {
  if (isMetricError(err)) return err;
  if (isUnavailable(err)) return new MetricError('unavailable', 'the database is not reachable');
  return err;
}
