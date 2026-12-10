import type { Pool } from 'pg';
import { drivingTimeByDriver } from '../../cars/queries.js';
import { logger } from '../../logger.js';
import { evaluate, evaluateSeries } from '../../metrics/evaluate.js';
import { getMetricsPool } from '../../metrics/pool.js';
import { listMetrics } from '../../metrics/store.js';
import { isMetricError } from '../../metrics/types.js';
import type {
  MetricDefinition,
  MetricResult,
  MetricRow,
  MetricSeriesResult,
} from '../../metrics/types.js';
import { SOURCES } from '../../metrics/whitelist.js';
import { createRefresher } from '../../explorer/refresher.js';
import type { ChangeReason } from '../../pipeline/hub-pipeline.js';
import {
  neighbourCars,
  resolveTargets,
  targetKey,
  type AliasContext,
  type AliasTarget,
} from './aliases.js';
import {
  entryKey,
  getMetricsSnapshot,
  setMetricsSnapshot,
  type CachedResult,
  type ExposedMetric,
  type TeammateRef,
} from './cache.js';

/** Everything a rebuild reads from outside. Defaults are the real thing; tests pass fakes. */
export interface EvaluatorDeps {
  sessionKey: () => string | null;
  /** The standings the overlay context holds, and who is player and camera. */
  aliases: () => Omit<AliasContext, 'occupant'>;
  occupant: (carIdx: number) => string | null;
  /** Called after a rebuild so live overlays redraw. */
  bump: () => void;
  pool?: () => Pool;
  loadMetrics?: () => Promise<MetricRow[]>;
  loadTeammates?: (sessionKey: string, carIdx: number) => Promise<TeammateRef[]>;
  evalValue?: (sessionKey: string, def: MetricDefinition, t: AliasTarget) => Promise<MetricResult>;
  evalSeries?: (
    sessionKey: string,
    def: MetricDefinition,
    t: AliasTarget,
  ) => Promise<MetricSeriesResult>;
  now?: () => number;
  /** An entry younger than this is not evaluated again (a camera cut only evaluates what is new). */
  freshMs?: number;
  /** Evaluations per rebuild; the rest wait for the next one. */
  maxEvaluations?: number;
  concurrency?: number;
}

const FRESH_MS = 4_000;
const MAX_EVALUATIONS = 300;
/** A target that left the warm set keeps its entry this long, so flipping back is instant. */
const KEEP_MS = 60_000;

const asTarget = (t: AliasTarget) => (t.kind === 'car' ? { carIdx: t.id } : { driverId: t.id });

function toExposed(m: MetricRow): ExposedMetric {
  return {
    id: m.id,
    slug: m.slug!,
    name: m.name,
    definition: m.definition,
    stamp: m.updatedAt,
  };
}

/**
 * Every target a metric should have a value for right now: the car and driver
 * aliases, the player's team drivers, and the cars around the player so an
 * overtake or a camera cut does not show `pending` on air.
 */
function warmTargets(
  ctx: AliasContext,
  def: MetricDefinition,
  teammates: readonly TeammateRef[],
): Map<string, AliasTarget> {
  const out = new Map<string, AliasTarget>();
  const add = (t: AliasTarget | null) => t && out.set(targetKey(t), t);
  for (const t of Object.values(resolveTargets(ctx, def))) add(t);
  for (const d of teammates) add({ kind: 'driver', id: d.id });
  if (SOURCES[def.source].hasCar) {
    for (const carIdx of neighbourCars(ctx)) add({ kind: 'car', id: carIdx });
  }
  return out;
}

/**
 * One rebuild of the overlay metric snapshot. Reads exposed metrics, works out
 * the warm targets, evaluates what is missing or old on the metrics pool, and
 * swaps the snapshot in. A failed evaluation keeps the previous value marked
 * stale; nothing here is ever called from the overlay request path.
 */
export async function rebuildOverlayMetrics(d: EvaluatorDeps): Promise<void> {
  const now = (d.now ?? Date.now)();
  const prev = getMetricsSnapshot();
  const pool = d.pool ?? getMetricsPool;
  const loadMetrics = d.loadMetrics ?? (() => listMetrics(pool()));
  const loadTeammates =
    d.loadTeammates ??
    (async (key: string, carIdx: number) =>
      (await drivingTimeByDriver(pool(), key, carIdx))
        .filter((r) => r.driverId)
        .map((r) => ({ id: r.driverId as string, name: r.driverName ?? r.driverId! })));
  const evalValue = d.evalValue ?? ((key, def, t) => evaluate(pool(), key, def, asTarget(t)));
  const evalSeries =
    d.evalSeries ?? ((key, def, t) => evaluateSeries(pool(), key, def, asTarget(t)));

  let exposed: ExposedMetric[];
  try {
    exposed = (await loadMetrics()).filter((m) => m.exposed && m.slug).map(toExposed);
  } catch (err) {
    // Without the list there is nothing to refresh; keep serving what we have, marked stale.
    markStale(prev);
    throw err;
  }

  const sessionKey = d.sessionKey();
  if (!sessionKey) {
    setMetricsSnapshot({ sessionKey: null, exposed, entries: new Map(), teammates: [] });
    d.bump();
    return;
  }

  const ctx: AliasContext = { ...d.aliases(), occupant: d.occupant };
  const sameSession = prev.sessionKey === sessionKey;
  let teammates = sameSession ? [...prev.teammates] : [];
  if (ctx.playerIdx !== null) {
    try {
      teammates = await loadTeammates(sessionKey, ctx.playerIdx);
    } catch (err) {
      logger.warn('[overlay-metrics] teammates unavailable', { error: String(err) });
    }
  }

  const stamps = new Map(exposed.map((m) => [m.id, m.stamp]));
  const wanted = new Map<number, Map<string, AliasTarget>>();
  for (const m of exposed) wanted.set(m.id, warmTargets(ctx, m.definition, teammates));

  // Keep entries of metrics that are still exposed and unchanged, and either
  // still wanted or recent enough to flip back to.
  const entries = new Map<string, CachedResult>();
  if (sameSession) {
    for (const [key, e] of prev.entries) {
      const id = Number(key.split('|')[0]);
      if (stamps.get(id) !== e.stamp) continue;
      const stillWanted = [...(wanted.get(id)?.values() ?? [])].some(
        (t) => entryKey(id, t) === key,
      );
      if (stillWanted || now - e.at < KEEP_MS) entries.set(key, e);
    }
  }

  const jobs: { m: ExposedMetric; t: AliasTarget; key: string }[] = [];
  for (const m of exposed) {
    for (const t of wanted.get(m.id)!.values()) {
      const key = entryKey(m.id, t);
      const have = entries.get(key);
      if (have && !have.stale && now - have.at < (d.freshMs ?? FRESH_MS)) continue;
      jobs.push({ m, t, key });
    }
  }
  const cap = d.maxEvaluations ?? MAX_EVALUATIONS;
  if (jobs.length > cap) {
    logger.warn('[overlay-metrics] too many evaluations; the rest wait for the next rebuild', {
      wanted: jobs.length,
      cap,
    });
    jobs.length = cap;
  }

  let unavailable = false;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (!unavailable) {
      const job = jobs[next++];
      if (!job) return;
      try {
        const result =
          job.m.definition.shape === 'series'
            ? await evalSeries(sessionKey, job.m.definition, job.t)
            : await evalValue(sessionKey, job.m.definition, job.t);
        entries.set(job.key, { result, at: now, stale: false, stamp: job.m.stamp });
      } catch (err) {
        const old = entries.get(job.key);
        if (old) entries.set(job.key, { ...old, stale: true });
        if (isMetricError(err) && err.code === 'unavailable') unavailable = true;
        else if (!isMetricError(err)) {
          logger.warn('[overlay-metrics] evaluation failed', {
            metric: job.m.slug,
            error: String(err),
          });
        }
      }
    }
  };
  await Promise.all(Array.from({ length: d.concurrency ?? 2 }, worker));

  setMetricsSnapshot({ sessionKey, exposed, entries, teammates });
  d.bump();
}

function markStale(s: ReturnType<typeof getMetricsSnapshot>): void {
  const entries = new Map<string, CachedResult>();
  for (const [k, e] of s.entries) entries.set(k, { ...e, stale: true });
  setMetricsSnapshot({ ...s, entries });
}

const TRIGGERS: ReadonlySet<ChangeReason> = new Set([
  'lap',
  'pit_stop',
  'session',
  'session_event',
]);
const FAST: ReadonlySet<ChangeReason> = new Set(['camera']);

/**
 * Keeps the overlay metric snapshot current: rebuilds after laps, pit stops and
 * session changes (at most every 5 s), within about a second of a camera cut,
 * and on a periodic tick so an open stint keeps moving.
 */
export function startOverlayMetrics(deps: EvaluatorDeps): {
  notify: (reason: ChangeReason) => void;
  stop: () => void;
} {
  const refresher = createRefresher({
    run: () => rebuildOverlayMetrics(deps),
    minIntervalMs: 5_000,
    periodicMs: 10_000,
    triggers: TRIGGERS,
    fast: { reasons: FAST, intervalMs: 1_000 },
    label: 'overlay-metrics',
  });
  refresher.notify('session');
  return refresher;
}
