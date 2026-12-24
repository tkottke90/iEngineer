// Ported from apps/hub-server/src/metrics/evaluate.ts (Docs/Specs/server-metrics.md). The database check lives in ./errors.ts.
import type { Pool } from 'pg';
import {
  buildQuery,
  buildSeriesQuery,
  type CarRestriction,
  type QueryOptions,
} from '../../utils/metrics-query.utils.js';
import { MetricError } from '../../types/metrics.js';
import type {
  MetricDefinition,
  MetricPoint,
  MetricResult,
  MetricSeriesResult,
  MetricTarget,
} from '../../types/metrics.js';
import { MAX_ID_LENGTH, SOURCES } from '../../utils/metrics-whitelist.utils.js';
import { isUnavailable } from './errors.js';

/**
 * Evaluates a validated definition for one car or driver of one session.
 * "No data" (nothing non-null matched) is `value: null`, never 0.
 */
export async function evaluate(
  pool: Pool,
  sessionKey: string,
  def: MetricDefinition,
  target: MetricTarget = {},
  cars: CarRestriction = 'all',
  options: QueryOptions = {},
): Promise<MetricResult> {
  checkTarget(target);
  const rolledUp =
    'rollup' in SOURCES[def.source] ? await samplesRolledUp(pool, sessionKey) : false;
  const { text, values } = buildQuery(def, target, sessionKey, cars, rolledUp, options);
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
  cars: CarRestriction = 'all',
  options: QueryOptions = {},
): Promise<MetricSeriesResult> {
  checkTarget(target);
  const rolledUp =
    'rollup' in SOURCES[def.source] ? await samplesRolledUp(pool, sessionKey) : false;
  const { text, values } = buildSeriesQuery(def, target, sessionKey, cars, rolledUp, options);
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

/** Whether a session's samples have rolled up: a metric over samples then reads the rollup (Docs/Specs/data-retention.md). */
async function samplesRolledUp(pool: Pool, sessionKey: string): Promise<boolean> {
  const rows = await run(
    pool,
    'SELECT samples_rolled_up_at IS NOT NULL AS rolled FROM sessions WHERE session_key = $1',
    [sessionKey],
  );
  return rows[0]?.rolled === true;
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

// Rows of a compiled query; each caller reads the columns its query selects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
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
