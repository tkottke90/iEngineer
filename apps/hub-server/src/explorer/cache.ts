import type { Pool } from 'pg';
import type { ExplorerSnapshot } from '@iracing-engineer/types';
import { logger } from '../logger.js';
import { buildSnapshot, newSampleState, type SampleState } from './build.js';

/** Finished sessions kept; a live session is always kept. */
const COMPLETED_KEPT = 3;

interface Entry {
  snapshot: ExplorerSnapshot;
  state: SampleState;
  usedAt: number;
}

interface Store {
  entries: Map<string, Entry>;
  /** Builds run one at a time on the small pool. */
  chain: Promise<unknown>;
}

// globalThis, because Vite dev can load the refresher and the page loaders
// through different module graphs.
const KEY = Symbol.for('iracing-engineer.explorer-cache');
type G = typeof globalThis & { [KEY]?: Store };

function store(): Store {
  const g = globalThis as G;
  return (g[KEY] ??= { entries: new Map(), chain: Promise.resolve() });
}

export function getCached(sessionKey: string): ExplorerSnapshot | null {
  const e = store().entries.get(sessionKey);
  if (!e) return null;
  e.usedAt = Date.now();
  return e.snapshot;
}

export function clearExplorerCache(): void {
  const s = store();
  s.entries.clear();
  s.chain = Promise.resolve();
}

function evict(): void {
  const done = [...store().entries.entries()].filter(([, e]) => !e.snapshot.live);
  done.sort((a, b) => b[1].usedAt - a[1].usedAt);
  for (const [k] of done.slice(COMPLETED_KEPT)) store().entries.delete(k);
}

/**
 * Rebuild one session's snapshot, after any build already running. A failure
 * keeps the previous snapshot and marks it stale, so a database blip never blanks
 * the charts; with nothing cached yet it throws.
 */
export function refreshSession(
  pool: Pool,
  sessionKey: string,
  live: boolean,
): Promise<ExplorerSnapshot> {
  const s = store();
  const run = async (): Promise<ExplorerSnapshot> => {
    const prev = s.entries.get(sessionKey);
    // A session that was live and has ended is read once more, in full.
    const state = prev ? prev.state : newSampleState();
    try {
      const snapshot = await buildSnapshot(pool, sessionKey, live, state);
      s.entries.set(sessionKey, { snapshot, state, usedAt: Date.now() });
      evict();
      return snapshot;
    } catch (err) {
      if (!prev) throw err;
      logger.warn('[explorer] rebuild failed; serving the previous snapshot', {
        sessionKey,
        error: String(err),
      });
      prev.snapshot = { ...prev.snapshot, stale: true };
      return prev.snapshot;
    }
  };
  const next = s.chain.then(run, run);
  s.chain = next.catch(() => undefined);
  return next;
}

/** A finished session is built once, on first request, and then kept. */
export async function ensureCompleted(pool: Pool, sessionKey: string): Promise<ExplorerSnapshot> {
  const hit = getCached(sessionKey);
  if (hit && !hit.live) return hit;
  return refreshSession(pool, sessionKey, false);
}
