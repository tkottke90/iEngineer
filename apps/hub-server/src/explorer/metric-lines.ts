import type { Pool } from 'pg';
import type {
  ExplorerMetricLine,
  ExplorerMetricOption,
  ExplorerPointKey,
} from '@iracing-engineer/types';
import { logger } from '../logger.js';
import { evaluate } from '../metrics/evaluate.js';
import { listMetrics } from '../metrics/store.js';
import type { MetricRow, MetricTarget } from '../metrics/types.js';
import { isMetricError } from '../metrics/types.js';

/** The metric source and field a chart's data point can carry a reference line for. */
export function metricFieldFor(point: ExplorerPointKey): { source: string; field: string } | null {
  switch (point) {
    case 'lap_time':
      return { source: 'laps', field: 'lap_time' };
    case 'fuel_used':
      return { source: 'laps', field: 'fuel_used' };
    case 'position':
    case 'class_position':
    case 'gap_to_leader':
      return { source: 'car_samples', field: point };
    default:
      return null; // gap to the car ahead or behind is derived, not stored
  }
}

interface Cached<T> {
  value: T;
  at: number;
  refreshing: boolean;
}

const KEY = Symbol.for('iracing-engineer.explorer-metric-cache');
type G = typeof globalThis & { [KEY]?: Map<string, Cached<unknown>> };
const cache = (): Map<string, Cached<unknown>> => ((globalThis as G)[KEY] ??= new Map());

export function clearMetricCache(): void {
  cache().clear();
}

/**
 * A cached read with a time to live. A stale value is served at once while one
 * refresh runs in the background, so a page push never waits on PostgreSQL after
 * the first read; `ttlMs` null never goes stale (a finished session).
 */
export async function cached<T>(
  key: string,
  ttlMs: number | null,
  load: () => Promise<T>,
): Promise<T> {
  const c = cache();
  const hit = c.get(key) as Cached<T> | undefined;
  if (hit) {
    const stale = ttlMs !== null && Date.now() - hit.at > ttlMs;
    if (stale && !hit.refreshing) {
      hit.refreshing = true;
      load().then(
        (value) => c.set(key, { value, at: Date.now(), refreshing: false }),
        () => {
          hit.refreshing = false;
        },
      );
    }
    return hit.value;
  }
  const value = await load();
  c.set(key, { value, at: Date.now(), refreshing: false });
  return value;
}

export interface MetricLinesResult {
  options: ExplorerMetricOption[];
  lines: ExplorerMetricLine[];
  note: string | null;
}

/**
 * Metrics offered for a data point, and the chosen one evaluated per driver (or
 * per car when no driver is picked). Cached, so a push never evaluates per
 * browser; a database failure becomes a note, never a failed page.
 */
export async function metricLines(
  pool: Pool,
  args: {
    sessionKey: string;
    live: boolean;
    point: ExplorerPointKey;
    metricId: number | null;
    cars: number[];
    drivers: string[];
  },
): Promise<MetricLinesResult> {
  const want = metricFieldFor(args.point);
  if (!want) return { options: [], lines: [], note: null };
  const ttl = args.live ? 10_000 : null;
  try {
    const all = await cached<MetricRow[]>('metrics', 10_000, () => listMetrics(pool));
    const fit = all.filter(
      (m) => m.definition.source === want.source && m.definition.field === want.field,
    );
    const options = fit.map((m) => ({ id: m.id, name: m.name }));
    const chosen = fit.find((m) => m.id === args.metricId);
    if (!chosen) return { options, lines: [], note: null };

    const targets: (MetricTarget & { carIdx?: number; driverId?: string })[] =
      args.drivers.length > 0
        ? args.drivers.map((driverId) => ({ driverId }))
        : args.cars.map((carIdx) => ({ carIdx }));
    const lines = await Promise.all(
      targets.map(async (t): Promise<ExplorerMetricLine> => {
        const k = `m:${args.sessionKey}:${chosen.id}:${chosen.updatedAt}:${t.driverId ?? ''}:${t.carIdx ?? ''}`;
        const r = await cached(k, ttl, () => evaluate(pool, args.sessionKey, chosen.definition, t));
        return {
          carIdx: t.carIdx ?? null,
          driverId: t.driverId ?? null,
          value: r.value,
          samples: r.samples,
          partial: r.partial,
        };
      }),
    );
    return {
      options,
      lines,
      note: lines.every((l) => l.value === null) && lines.length ? 'no data for this metric' : null,
    };
  } catch (err) {
    if (!isMetricError(err)) logger.warn('[explorer] metric lines failed', { error: String(err) });
    return { options: [], lines: [], note: 'metrics unavailable' };
  }
}
