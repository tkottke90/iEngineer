import type { Pool } from 'pg';
import { buildQuery } from './query.js';
import { MetricError } from './types.js';
import type { MetricDefinition, MetricResult, MetricTarget } from './types.js';
import { MAX_ID_LENGTH } from './whitelist.js';

/**
 * Evaluates a validated definition for one car or driver of one session.
 * "No data" (nothing non-null matched) is `value: null`, never 0.
 */
export async function evaluate(
  pool: Pool,
  sessionKey: string,
  def: MetricDefinition,
  target: MetricTarget = {},
): Promise<MetricResult> {
  if (target.carIdx !== undefined && !Number.isInteger(target.carIdx)) {
    throw new MetricError('invalid', 'carIdx must be an integer', { carIdx: 'must be an integer' });
  }
  if (
    target.driverId !== undefined &&
    (typeof target.driverId !== 'string' ||
      target.driverId.length === 0 ||
      target.driverId.length > MAX_ID_LENGTH)
  ) {
    throw new MetricError('invalid', 'driverId is not valid', {
      driverId: 'must be a non-empty string',
    });
  }
  const { text, values } = buildQuery(def, target, sessionKey);
  try {
    const { rows } = await pool.query(text, values);
    const row = rows[0];
    const samples = Number(row.samples);
    if (samples === 0 || row.value === null) {
      return { value: null, samples: 0, partial: false, status: 'no_data' };
    }
    return { value: Number(row.value), samples, partial: row.partial === true, status: 'ok' };
  } catch (err) {
    const code = (err as { code?: string }).code;
    // 57014 is a cancelled statement: the metrics pool's timeout.
    if (code === '57014') throw new MetricError('timeout', 'the metric took too long to evaluate');
    if (isUnavailable(err)) throw new MetricError('unavailable', 'the database is not reachable');
    throw err;
  }
}

function isUnavailable(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  if (e.code && /^(08|57P|53)/.test(e.code)) return true;
  if (e.code && /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)/.test(e.code)) return true;
  return /timeout exceeded when trying to connect|Connection terminated/i.test(e.message ?? '');
}
