import pg from 'pg';
import { logger } from '../logger.js';

// Its own small pool, anchored on globalThis like the others: a long first build
// or a slow metric can only exhaust these connections, never the persistence
// writer's, the overlay store's or the metrics page's. The short statement
// timeout bounds each read; the first build of a long session is chunked to fit it.
const KEY = Symbol.for('iracing-engineer.explorer-pool');
type G = typeof globalThis & { [KEY]?: pg.Pool | null };

export function getExplorerPool(): pg.Pool {
  const g = globalThis as G;
  if (!g[KEY]) {
    const pool = new pg.Pool({
      ...(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {}),
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2,
    });
    pool.on('error', (err) => logger.warn('[explorer] pool error', { error: String(err) }));
    g[KEY] = pool;
  }
  return g[KEY]!;
}

export async function closeExplorerPool(): Promise<void> {
  const g = globalThis as G;
  if (g[KEY]) {
    await g[KEY]!.end();
    g[KEY] = null;
  }
}
