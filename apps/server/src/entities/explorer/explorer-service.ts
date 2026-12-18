import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type {
  ExplorerMetricLine,
  ExplorerMetricOption,
  ExplorerPointKey,
  ExplorerSlice,
  ExplorerSnapshot
} from '@iracing-engineer/types';
import type { WebsocketEvent } from '../../types/websockets.js';
import { isMetricError, type MetricRow, type MetricTarget } from '../../types/metrics.js';
import type { ChangeReason } from '../analysis-pipeline.js';
import { createRefresher } from '../refresher.js';
import { evaluate } from '../metrics/evaluate.js';
import { listSessions } from '../metrics/queries.js';
import { listMetrics } from '../metrics/store.js';
import { metricFieldFor, parseParams, type ExplorerParams } from '../../utils/explorer-params.utils.js';
import { emptySlice, sliceSnapshot } from '../../utils/explorer-slice.utils.js';
import { carList, type CarAccess, type SessionViewer } from '../session-access.js';
import { buildSnapshot, newSampleState, type SampleState } from './build.js';

// The hub's explorer cache, metric-line cache, loader and runner (apps/hub-server/src/explorer/cache.ts,
// metric-lines.ts, feed.ts, runner.ts) as one service. Their state lived on globalThis only because Vite dev could
// load them through two module graphs; here it is instance state. Docs/Specs/server-explorer-feed.md.

export type PoolFactory = (config: PoolConfig) => Pool;
export type SnapshotBuilder = typeof buildSnapshot;

export interface ExplorerDeps {
  /** The live sessions, oldest first (Docs/Specs/concurrent-sessions.md §3). */
  liveKeys: () => string[];
  /** A live session's player car, if known. */
  playerCarIdx: (sessionKey: string) => number | null;
  /** Sends an event to a live session's explorer room. */
  publish: (sessionKey: string, event: WebsocketEvent) => void;
  /** How many sockets watch a live session's explorer room. */
  subscriberCount: (sessionKey: string) => number;
  /** Builds one session's snapshot; the default reads PostgreSQL. */
  build?: SnapshotBuilder;
}

/** Finished sessions kept; a live session is always kept. */
const COMPLETED_KEPT = 3;
/** How long a live session's metric values and the session list are served before a refresh. */
const LIVE_TTL_MS = 10_000;

interface Entry {
  snapshot: ExplorerSnapshot;
  state: SampleState;
  usedAt: number;
}

interface Cached<T> {
  value: T;
  at: number;
  refreshing: boolean;
}

export interface MetricLinesResult {
  options: ExplorerMetricOption[];
  lines: ExplorerMetricLine[];
  note: string | null;
}

/** What the caller may see (Docs/Specs/session-bindings.md §4). */
export interface ExplorerAccess {
  /** Whose sessions the picker lists. */
  viewer: SessionViewer;
  /** The caller's own live session, or null; left out, the oldest live session (an admin's or a test's view). */
  liveKey?: string | null;
  /** The caller's cars in a session they may see. */
  carsOf: (sessionKey: string) => Promise<CarAccess>;
  /** The caller, whose metrics are offered as reference lines with the built-ins; left out, the built-ins only. */
  userId?: number | null;
}

/** Everything, as for an admin or a caller with no user (tests). */
const OPEN_ACCESS: ExplorerAccess = { viewer: 'all', carsOf: () => Promise.resolve('all') };

/**
 * The session explorer: an in-memory snapshot of each live session someone watches, rebuilt in the background on a
 * small pool of its own; finished sessions built once and kept; and slices cut from memory per request. A database
 * failure is a degraded slice, never an error.
 */
export class ExplorerService {
  private readonly pool: Pool;
  private readonly build: SnapshotBuilder;
  private readonly entries = new Map<string, Entry>();
  /** Builds run one at a time on the small pool. */
  private chain: Promise<unknown> = Promise.resolve();
  private readonly memo = new Map<string, Cached<unknown>>();
  private refresher: ReturnType<typeof createRefresher> | null = null;
  /** The live sessions at the last refresh, so one that ended gets its final read. */
  private previousLive = new Set<string>();

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    private readonly deps: ExplorerDeps,
    factory: PoolFactory = (config) => new pg.Pool(config)
  ) {
    // Its own small pool: a long first build or a slow metric can only exhaust these connections, never the
    // persistence writer's or the metric routes'. The short statement timeout bounds each read; the first build of a
    // long session is chunked to fit it.
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2
    });
    this.pool.on('error', (err) => this.logger.warn('Explorer pool error', { error: String(err) }));
    this.build = deps.build ?? buildSnapshot;
  }

  /** Starts keeping the live session fresh and telling subscribers. */
  start(): void {
    if (this.refresher) return;
    this.refresher = createRefresher({ run: () => this.refreshLive(), logger: this.logger, label: 'explorer' });
  }

  /** A pipeline change; laps, pit stops and session changes schedule a rebuild once started. */
  notify(reason: ChangeReason): void {
    this.refresher?.notify(reason);
  }

  async stop(): Promise<void> {
    this.refresher?.stop();
    this.refresher = null;
    await this.pool.end().catch(() => {});
  }

  /**
   * The slice a client asked for. The live session comes from memory; a finished one is built once from PostgreSQL
   * and then kept. A database failure with nothing cached is an `unavailable` slice, never an error.
   */
  async slice(
    query: Record<string, string | undefined>,
    access: ExplorerAccess = OPEN_ACCESS
  ): Promise<ExplorerSlice> {
    const params: ExplorerParams = parseParams(query);
    const base = { axis: params.axis, point: params.point };
    const liveKeys = this.deps.liveKeys();
    const isLive = (key: string) => liveKeys.includes(key);
    // The caller's own live session only (Docs/Specs/session-bindings.md §4, Docs/Specs/concurrent-sessions.md §3).
    const live = access.liveKey === undefined ? (liveKeys[0] ?? null) : access.liveKey;

    let sessions: ExplorerSlice['sessions'] = [];
    try {
      const who = access.viewer === 'all' ? 'all' : access.viewer.userId;
      sessions = await this.cached(`sessions:${who}`, LIVE_TTL_MS, () =>
        listSessions(this.pool, undefined, access.viewer)
      );
    } catch {
      // The picker is optional; the live session still works from memory.
    }

    const key = params.session ?? live ?? sessions[0]?.sessionKey ?? null;
    if (!key) return { ...emptySlice('empty', base), sessions, liveSessionKey: live };

    let snap = this.getCached(key);
    if (!snap || (snap.live && !isLive(key))) {
      // Not cached (a finished session), or the session ended since the last rebuild.
      try {
        snap = isLive(key) ? null : await this.ensureCompleted(key);
      } catch {
        return { ...emptySlice('unavailable', base, key), sessions, liveSessionKey: live };
      }
    }
    if (!snap) return { ...emptySlice('empty', base, key), sessions, liveSessionKey: live };

    const player = isLive(key) ? this.deps.playerCarIdx(key) : null;
    const found = snap;
    const first = found.cars.find((c) => found.laps.some((l) => l.carIdx === c.carIdx))?.carIdx;
    const cars =
      params.cars.length > 0
        ? params.cars
        : [key === live && player !== null ? player : first].filter((c): c is number => c !== undefined);

    const allowedCars = await access.carsOf(key);
    const slice = sliceSnapshot(found, {
      cars,
      allowedCars,
      drivers: params.drivers,
      point: params.point,
      axis: params.axis,
      scope: params.scope,
      maxLines: params.maxLines ?? undefined
    });
    const m = await this.metricLines({
      sessionKey: key,
      live: found.live,
      point: params.point,
      metricId: params.metric,
      cars: slice.selectedCars,
      drivers: params.drivers,
      allowedCars,
      userId: access.userId ?? null
    });
    return {
      ...slice,
      sessions,
      liveSessionKey: live,
      metrics: m.options,
      metricLines: m.lines,
      metricNote: m.note
    };
  }

  getCached(sessionKey: string): ExplorerSnapshot | null {
    const e = this.entries.get(sessionKey);
    if (!e) return null;
    e.usedAt = Date.now();
    return e.snapshot;
  }

  /**
   * Rebuild one session's snapshot, after any build already running. A failure keeps the previous snapshot and marks
   * it stale, so a database blip never blanks the charts; with nothing cached yet it throws.
   */
  refreshSession(sessionKey: string, live: boolean): Promise<ExplorerSnapshot> {
    const run = async (): Promise<ExplorerSnapshot> => {
      const prev = this.entries.get(sessionKey);
      // A session that was live and has ended is read once more, in full.
      const state = prev ? prev.state : newSampleState();
      try {
        const snapshot = await this.build(this.pool, sessionKey, live, state);
        this.entries.set(sessionKey, { snapshot, state, usedAt: Date.now() });
        this.evict();
        return snapshot;
      } catch (err) {
        if (!prev) throw err;
        this.logger.warn('Explorer rebuild failed; serving the previous snapshot', {
          sessionKey,
          error: String(err)
        });
        prev.snapshot = { ...prev.snapshot, stale: true };
        return prev.snapshot;
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** A finished session is built once, on first request, and then kept. */
  async ensureCompleted(sessionKey: string): Promise<ExplorerSnapshot> {
    const hit = this.getCached(sessionKey);
    if (hit && !hit.live) return hit;
    return this.refreshSession(sessionKey, false);
  }

  /**
   * Metrics offered for a data point, and the chosen one evaluated per driver (or per car when no driver is picked).
   * Cached, so a push never evaluates per browser; a database failure becomes a note, never a failed slice.
   */
  async metricLines(args: {
    sessionKey: string;
    live: boolean;
    point: ExplorerPointKey;
    metricId: number | null;
    cars: number[];
    drivers: string[];
    /** The caller's cars, for metrics over car data. Default: all. */
    allowedCars?: ReadonlySet<number> | 'all';
    /** Whose metrics are offered with the built-ins (Docs/Specs/metric-builder.md §1). */
    userId?: number | null;
  }): Promise<MetricLinesResult> {
    const want = metricFieldFor(args.point);
    if (!want) return { options: [], lines: [], note: null };
    const ttl = args.live ? LIVE_TTL_MS : null;
    try {
      const owner = args.userId ?? null;
      const all = await this.cached<MetricRow[]>(`metrics:${owner ?? '-'}`, LIVE_TTL_MS, () =>
        listMetrics(this.pool, owner)
      );
      const fit = all.filter((m) => m.definition.source === want.source && m.definition.field === want.field);
      const options = fit.map((m) => ({ id: m.id, name: m.name }));
      const chosen = fit.find((m) => m.id === args.metricId);
      if (!chosen) return { options, lines: [], note: null };

      const targets: MetricTarget[] =
        args.drivers.length > 0
          ? args.drivers.map((driverId) => ({ driverId }))
          : args.cars.map((carIdx) => ({ carIdx }));
      const lines = await Promise.all(
        targets.map(async (t): Promise<ExplorerMetricLine> => {
          const cars = carList(args.allowedCars ?? 'all');
          const only = cars === 'all' ? 'all' : [...cars].sort((a, b) => a - b).join(',');
          const k = `m:${args.sessionKey}:${chosen.id}:${chosen.updatedAt}:${t.driverId ?? ''}:${t.carIdx ?? ''}:${only}`;
          const r = await this.cached(k, ttl, () => evaluate(this.pool, args.sessionKey, chosen.definition, t, cars));
          return {
            carIdx: t.carIdx ?? null,
            driverId: t.driverId ?? null,
            value: r.value,
            samples: r.samples,
            partial: r.partial
          };
        })
      );
      return {
        options,
        lines,
        note: lines.every((l) => l.value === null) && lines.length ? 'no data for this metric' : null
      };
    } catch (err) {
      if (!isMetricError(err)) this.logger.warn('Explorer metric lines failed', { error: String(err) });
      return { options: [], lines: [], note: 'metrics unavailable' };
    }
  }

  /**
   * A cached read with a time to live. A stale value is served at once while one refresh runs in the background, so
   * a push never waits on PostgreSQL after the first read; `ttlMs` null never goes stale (a finished session).
   */
  async cached<T>(key: string, ttlMs: number | null, load: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key) as Cached<T> | undefined;
    if (hit) {
      const stale = ttlMs !== null && Date.now() - hit.at > ttlMs;
      if (stale && !hit.refreshing) {
        hit.refreshing = true;
        load().then(
          (value) => this.memo.set(key, { value, at: Date.now(), refreshing: false }),
          () => {
            hit.refreshing = false;
          }
        );
      }
      return hit.value;
    }
    const value = await load();
    this.memo.set(key, { value, at: Date.now(), refreshing: false });
    return value;
  }

  /**
   * One refresher run: a session that has just ended is read once more, in full, so its last tick is not lost; then
   * each live session someone watches is rebuilt, and its subscribers are told. A session nobody watches is not read.
   */
  private async refreshLive(): Promise<void> {
    const keys = this.deps.liveKeys();
    for (const ended of this.previousLive) {
      if (keys.includes(ended) || !this.entries.has(ended)) continue;
      await this.refreshSession(ended, false).catch((err: unknown) =>
        this.logger.warn('Explorer final read of the ended session failed', { sessionKey: ended, error: String(err) })
      );
    }
    this.previousLive = new Set(keys);

    for (const key of keys) {
      if (this.deps.subscriberCount(key) === 0) continue;
      try {
        const snapshot = await this.refreshSession(key, true);
        this.deps.publish(key, {
          type: 'explorer:changed',
          details: { sessionKey: key, builtAt: snapshot.builtAt, stale: snapshot.stale }
        });
      } catch (err) {
        this.logger.warn('Explorer refresh failed', { sessionKey: key, error: String(err) });
      }
    }
  }

  private evict(): void {
    const done = [...this.entries.entries()].filter(([, e]) => !e.snapshot.live);
    done.sort((a, b) => b[1].usedAt - a[1].usedAt);
    for (const [k] of done.slice(COMPLETED_KEPT)) this.entries.delete(k);
  }
}
