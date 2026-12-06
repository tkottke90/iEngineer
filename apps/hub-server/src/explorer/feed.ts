import type { ExplorerSlice } from '@iracing-engineer/types';
import { getTelemetryState } from '../state/telemetry-store.js';
import { listSessions } from '../metrics/queries.js';
import { ensureCompleted, getCached } from './cache.js';
import { cached, metricLines } from './metric-lines.js';
import { parseParams, type ExplorerParams } from './params.js';
import { getExplorerPool } from './pool.js';
import { emptySlice, sliceSnapshot } from './slice.js';

/**
 * The page's data. The live session comes from memory; a finished one is built
 * once from PostgreSQL and then kept. A database failure with nothing cached is
 * an `unavailable` slice, never an error.
 */
export async function loadExplorer(
  query: Record<string, string | undefined>,
): Promise<ExplorerSlice> {
  const params: ExplorerParams = parseParams(query);
  const base = { axis: params.axis, point: params.point };
  const pool = getExplorerPool();
  const live = getTelemetryState().sessionKey;

  let sessions: ExplorerSlice['sessions'] = [];
  try {
    sessions = await cached('sessions', 10_000, () => listSessions(pool));
  } catch {
    // The picker is optional; the live session still works from memory.
  }

  const key = params.session ?? live ?? sessions[0]?.sessionKey ?? null;
  if (!key) return { ...emptySlice('empty', base), sessions, liveSessionKey: live };

  let snap = getCached(key);
  if (!snap || (snap.live && key !== live)) {
    // Not cached (a finished session), or the session ended since the last rebuild.
    try {
      snap = key === live ? null : await ensureCompleted(pool, key);
    } catch {
      return { ...emptySlice('unavailable', base, key), sessions, liveSessionKey: live };
    }
  }
  if (!snap) return { ...emptySlice('empty', base, key), sessions, liveSessionKey: live };

  const player = getTelemetryState().live?.playerCarIdx ?? null;
  const first = snap.cars.find((c) => snap!.laps.some((l) => l.carIdx === c.carIdx))?.carIdx;
  const cars =
    params.cars.length > 0
      ? params.cars
      : [key === live && player !== null ? player : first].filter(
          (c): c is number => c !== undefined,
        );

  const slice = sliceSnapshot(snap, {
    cars,
    drivers: params.drivers,
    point: params.point,
    axis: params.axis,
    scope: params.scope,
    maxLines: params.maxLines ?? undefined,
  });
  const m = await metricLines(pool, {
    sessionKey: key,
    live: snap.live,
    point: params.point,
    metricId: params.metric,
    cars: slice.selectedCars,
    drivers: params.drivers,
  });
  return {
    ...slice,
    sessions,
    liveSessionKey: live,
    metrics: m.options,
    metricLines: m.lines,
    metricNote: m.note,
  };
}
