// Ported from apps/hub-server/src/overlays/metrics/cache.ts (the snapshot) and evaluator.ts
// (Docs/Specs/server-overlays-metrics.md). The snapshot lived on globalThis only because Vite dev could load modules
// twice; here it is instance state. The hub shared the metric routes' pool; this runs on a pool of its own.
import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { ChangeReason } from '../../analysis-pipeline.js';
import { DEFAULT_TRIGGERS, createRefresher } from '../../refresher.js';
import { drivingTimeByDriver } from '../../car-queries.js';
import { evaluate, evaluateSeries } from '../../metrics/evaluate.js';
import { toMetricError } from '../../metrics/errors.js';
import { listMetrics } from '../../metrics/store.js';
import {
  isMetricError,
  type MetricDefinition,
  type MetricResult,
  type MetricRow,
  type MetricSeriesResult,
} from '../../../types/metrics.js';
import { SOURCES } from '../../../utils/metrics-whitelist.utils.js';
import type { CarRestriction } from '../../../utils/metrics-query.utils.js';
import {
  neighbourCars,
  resolveTargets,
  targetKey,
  type AliasContext,
  type AliasTarget,
} from './aliases.js';
import {
  entryKey,
  type CachedResult,
  type ExposedMetric,
  type MetricsInput,
  type MetricsSnapshot,
  type TeammateRef,
} from './types.js';

export type PoolFactory = (config: PoolConfig) => Pool;

/** Everything a rebuild reads from outside. The optional seams default to this instance's pool; tests pass fakes. */
export interface OverlayMetricsDeps {
  sessionKey: () => string | null;
  /** The standings the overlay context holds, and who is player and camera. */
  aliases: () => Omit<AliasContext, 'occupant'>;
  occupant: (carIdx: number) => string | null;
  /** Called after a rebuild so live overlays redraw. */
  bump: () => void;
  /** Whose metrics are evaluated with the built-ins: the overlay's owner (Docs/Specs/metric-builder.md §5). */
  ownerId?: number | null;
  /** The cars whose car data may be read: the key holder's in the session. Default: every car. */
  cars?: () => Promise<CarRestriction>;
  loadMetrics?: () => Promise<MetricRow[]>;
  loadTeammates?: (sessionKey: string, carIdx: number) => Promise<TeammateRef[]>;
  evalValue?: (
    sessionKey: string,
    def: MetricDefinition,
    t: AliasTarget,
    cars: CarRestriction,
  ) => Promise<MetricResult>;
  evalSeries?: (
    sessionKey: string,
    def: MetricDefinition,
    t: AliasTarget,
    cars: CarRestriction,
  ) => Promise<MetricSeriesResult>;
  now?: () => number;
  /** An entry younger than this is not evaluated again (a camera cut only evaluates what is new). */
  freshMs?: number;
  /** Evaluations per rebuild; the rest wait for the next one. */
  maxEvaluations?: number;
  concurrency?: number;
  /** A pool shared with other sessions' metrics (owned by the caller, not ended here). */
  sharedPool?: Pool;
}

const FRESH_MS = 4_000;
const MAX_EVALUATIONS = 300;
/** A target that left the warm set keeps its entry this long, so flipping back is instant. */
const KEEP_MS = 60_000;
const FAST: ReadonlySet<ChangeReason> = new Set(['camera']);

// The session alias has no target: the whole session.
const asTarget = (t: AliasTarget) =>
  t.kind === 'car' ? { carIdx: t.id } : t.kind === 'driver' ? { driverId: t.id } : {};

const empty = (): MetricsSnapshot => ({
  sessionKey: null,
  exposed: [],
  entries: new Map(),
  teammates: [],
});

export function toExposed(m: MetricRow): ExposedMetric {
  return { id: m.id, slug: m.slug!, name: m.name, definition: m.definition, stamp: m.updatedAt };
}

/**
 * Every target a metric should have a value for right now: the car and driver aliases, the player's team drivers, and
 * the cars around the player so an overtake or a camera cut does not show `pending` on air.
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
 * The metrics an overlay reads: every one with a slug, the built-ins first. A user's slug can never be a built-in's, but
 * should one be seeded later, the built-in keeps the name and the user's metric is left out.
 */
export function offered(rows: readonly MetricRow[], logger?: NamespacedLogger): ExposedMetric[] {
  const seen = new Set<string>();
  const out: ExposedMetric[] = [];
  for (const m of rows) {
    if (!m.slug) continue;
    if (seen.has(m.slug)) {
      logger?.warn('A metric shares a built-in slug and is left out of overlays', {
        metric: m.id,
        slug: m.slug,
      });
      continue;
    }
    seen.add(m.slug);
    out.push(toExposed(m));
  }
  return out;
}

/**
 * Metrics offered to overlays, kept evaluated in memory for the live session. A background refresher rebuilds the
 * snapshot on its own small pool; `/o/*` only ever reads it. No data is null, never 0.
 */
export class OverlayMetrics {
  private readonly pool: Pool;
  private snapshot: MetricsSnapshot = empty();
  private refresher: ReturnType<typeof createRefresher> | null = null;
  private reloading: Promise<void> | null = null;
  private again = false;

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    private readonly deps: OverlayMetricsDeps,
    factory: PoolFactory = (config) => new pg.Pool(config),
  ) {
    // Its own pool: a rebuild queues up to MAX_EVALUATIONS, two at a time, and must never hold the metric routes'
    // connections.
    if (deps.sharedPool) {
      this.pool = deps.sharedPool;
      return;
    }
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2,
    });
    this.pool.on('error', (err) =>
      this.logger.warn('Overlay metrics pool error', { error: String(err) }),
    );
  }

  /** The last snapshot, as a rebuild left it. */
  get current(): MetricsSnapshot {
    return this.snapshot;
  }

  /** The metrics offered to overlays, for the sample data and the editor. */
  exposed(): readonly ExposedMetric[] {
    return this.snapshot.exposed;
  }

  /** The context builder's view of the snapshot. A value of an edited metric counts as not yet evaluated. */
  input(occupant: (carIdx: number) => string | null): MetricsInput {
    const s = this.snapshot;
    const stamps = new Map(s.exposed.map((m) => [m.id, m.stamp]));
    return {
      exposed: s.exposed,
      teammates: s.teammates,
      occupant,
      get: (id, target) => {
        const e = s.entries.get(entryKey(id, target));
        return e && e.stamp === stamps.get(id) ? e : undefined;
      },
    };
  }

  /**
   * Keeps the snapshot current: rebuilds after laps, pit stops and session changes (at most every 5 s), within about a
   * second of a camera cut, and on a periodic tick so an open stint keeps moving. Starts with one rebuild.
   */
  start(): void {
    if (this.refresher) return;
    this.refresher = createRefresher({
      run: () => this.rebuild(),
      minIntervalMs: 5_000,
      periodicMs: 10_000,
      triggers: DEFAULT_TRIGGERS,
      fast: { reasons: FAST, intervalMs: 1_000 },
      label: 'overlay-metrics',
      logger: this.logger,
    });
    this.refresher.notify('session');
  }

  notify(reason: ChangeReason): void {
    this.refresher?.notify(reason);
  }

  /**
   * Rebuilds now, outside the refresher's interval: the owner saved a metric, and the overlay should show it at once.
   * A reload while one runs runs once more after it, so the last save is always read.
   */
  reload(): void {
    if (this.reloading) {
      this.again = true;
      return;
    }
    this.reloading = this.rebuild()
      .catch((err: unknown) => {
        this.logger.warn('Overlay metrics reload failed', { error: String(err) });
      })
      .finally(() => {
        this.reloading = null;
        if (this.again) {
          this.again = false;
          this.reload();
        }
      });
  }

  async stop(): Promise<void> {
    this.refresher?.stop();
    this.refresher = null;
    if (!this.deps.sharedPool) await this.pool.end().catch(() => {});
  }

  /**
   * One rebuild. Reads exposed metrics, works out the warm targets, evaluates what is missing or old, and swaps the
   * snapshot in. A failed evaluation keeps the previous value marked stale; nothing here runs on a request.
   */
  async rebuild(): Promise<void> {
    const d = this.deps;
    const now = (d.now ?? Date.now)();
    const prev = this.snapshot;
    const loadMetrics =
      d.loadMetrics ?? (() => this.db(() => listMetrics(this.pool, d.ownerId ?? null)));
    const loadTeammates =
      d.loadTeammates ??
      (async (key: string, carIdx: number) =>
        (await this.db(() => drivingTimeByDriver(this.pool, key, carIdx)))
          .filter((r) => r.driverId)
          .map((r) => ({ id: r.driverId as string, name: r.driverName ?? r.driverId! })));
    const evalValue =
      d.evalValue ??
      ((key, def, t, cars) => this.db(() => evaluate(this.pool, key, def, asTarget(t), cars)));
    const evalSeries =
      d.evalSeries ??
      ((key, def, t, cars) =>
        this.db(() => evaluateSeries(this.pool, key, def, asTarget(t), cars)));

    let exposed: ExposedMetric[];
    try {
      exposed = offered(await loadMetrics(), this.logger);
    } catch (err) {
      // Without the list there is nothing to refresh; keep serving what we have, marked stale.
      this.markStale();
      throw err;
    }

    const sessionKey = d.sessionKey();
    if (!sessionKey) {
      this.snapshot = { sessionKey: null, exposed, entries: new Map(), teammates: [] };
      d.bump();
      return;
    }

    const ctx: AliasContext = { ...d.aliases(), occupant: d.occupant };
    // Car data the key holder may not see reads as no data. Their access unknown, none of it is read.
    const cars: CarRestriction = d.cars ? await d.cars().catch(() => [] as number[]) : 'all';
    const sameSession = prev.sessionKey === sessionKey;
    let teammates = sameSession ? [...prev.teammates] : [];
    if (ctx.playerIdx !== null) {
      try {
        teammates = await loadTeammates(sessionKey, ctx.playerIdx);
      } catch (err) {
        this.logger.warn('Overlay metric teammates unavailable', { error: String(err) });
      }
    }

    const stamps = new Map(exposed.map((m) => [m.id, m.stamp]));
    const wanted = new Map<number, Map<string, AliasTarget>>();
    for (const m of exposed) wanted.set(m.id, warmTargets(ctx, m.definition, teammates));

    // Keep entries of metrics that are still exposed and unchanged, and either still wanted or recent enough to flip
    // back to.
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
      this.logger.warn('Too many overlay metric evaluations; the rest wait for the next rebuild', {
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
              ? await evalSeries(sessionKey, job.m.definition, job.t, cars)
              : await evalValue(sessionKey, job.m.definition, job.t, cars);
          entries.set(job.key, { result, at: now, stale: false, stamp: job.m.stamp });
        } catch (err) {
          const old = entries.get(job.key);
          if (old) entries.set(job.key, { ...old, stale: true });
          if (isMetricError(err) && err.code === 'unavailable') unavailable = true;
          else if (!isMetricError(err)) {
            this.logger.warn('Overlay metric evaluation failed', {
              metric: job.m.slug,
              error: String(err),
            });
          }
        }
      }
    };
    await Promise.all(Array.from({ length: d.concurrency ?? 2 }, worker));

    this.snapshot = { sessionKey, exposed, entries, teammates };
    d.bump();
  }

  /** A database call whose outage becomes MetricError('unavailable'), which stops a rebuild's queue. */
  private async db<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw toMetricError(err);
    }
  }

  private markStale(): void {
    const entries = new Map<string, CachedResult>();
    for (const [k, e] of this.snapshot.entries) entries.set(k, { ...e, stale: true });
    this.snapshot = { ...this.snapshot, entries };
  }
}
