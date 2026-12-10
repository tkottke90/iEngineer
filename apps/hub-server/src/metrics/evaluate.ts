import type { Pool } from 'pg';
import { buildQuery, buildSeriesQuery } from './query.js';
import { MetricError } from './types.js';
import type {
  MetricDefinition,
  MetricPoint,
  MetricResult,
  MetricSeriesResult,
  MetricTarget,
} from './types.js';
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
  checkTarget(target);
  const { text, values } = buildQuery(def, target, sessionKey);
  const rows = await run(pool, text, values);
  const row = rows[0];
  const samples = Number(row.samples);
  if (samples === 0 || row.value === null) {
    return { value: null, samples: 0, partial: false, status: 'no_data' };
  }
  return { value: Number(row.value), samples, partial: row.partial === true, status: 'ok' };
}

/**
 * Evaluates a series definition: one point per lap or stint, oldest first.
 * Sparse, and `no_data` with no points when nothing matched, never zeros.
 */
export async function evaluateSeries(
  pool: Pool,
  sessionKey: string,
  def: MetricDefinition,
  target: MetricTarget = {},
): Promise<MetricSeriesResult> {
  checkTarget(target);
  const { text, values } = buildSeriesQuery(def, target, sessionKey);
  const rows = (await run(pool, text, values)).filter((r) => r.y !== null);
  if (rows.length === 0) return { points: [], partial: false, status: 'no_data' };
  // The query returns the newest `limit` points, newest first.
  const points: MetricPoint[] = rows.reverse().map((r) => {
    const p: MetricPoint = { x: Number(r.x), y: Number(r.y) };
    if (r.driver_id) p.driverId = String(r.driver_id);
    return p;
  });
  return { points, partial: rows[rows.length - 1].partial === true, status: 'ok' };
}

function checkTarget(target: MetricTarget): void {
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
}

async function run(pool: Pool, text: string, values: unknown[]): Promise<Record<string, any>[]> {
  try {
    const { rows } = await pool.query(text, values);
    return rows;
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
