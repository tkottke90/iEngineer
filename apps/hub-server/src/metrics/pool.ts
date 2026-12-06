import pg from 'pg';
import { logger } from '../logger.js';

// Its own small pool, anchored on globalThis like the main one: a slow metric
// can only exhaust these two connections, never the persistence writer's or the
// overlay store's, and its short statement timeout bounds the work.
const KEY = Symbol.for('iracing-engineer.metrics-pool');
type G = typeof globalThis & { [KEY]?: pg.Pool | null };

export function getMetricsPool(): pg.Pool {
  const g = globalThis as G;
  if (!g[KEY]) {
    const pool = new pg.Pool({
      ...(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {}),
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2,
    });
    pool.on('error', (err) => logger.warn('[metrics] pool error', { error: String(err) }));
    g[KEY] = pool;
  }
  return g[KEY]!;
}

export async function closeMetricsPool(): Promise<void> {
  const g = globalThis as G;
  if (g[KEY]) {
    await g[KEY]!.end();
    g[KEY] = null;
  }
}
