import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type {
  ExploreCatalogue,
  ExploreDimension,
  ExploreGroupValue,
  ExploreLimits,
  ExploreQuery,
  ExploreResult,
  ExploreSeries,
  ExploreVersions,
} from '@iracing-engineer/types';
import { kindsOf } from '@iracing-engineer/types';
import type { ExploreConfig } from '../../types/config.js';
import { MetricError } from '../../types/metrics.js';
import { SOURCES } from '../../utils/metrics-whitelist.utils.js';
import { buildExploreQuery, type ExploreScope } from '../../utils/explore-query.utils.js';
import { catalogue } from '../../utils/explore-whitelist.utils.js';
import type { CarRestriction } from '../../utils/metrics-query.utils.js';
import { toMetricError } from '../metrics/errors.js';
import {
  listSessions,
  listSessionTargets,
  type SessionSummary,
  type SessionTargets,
} from '../metrics/queries.js';
import type { SessionViewer } from '../session-access.js';
import { rolledUpSessions, sessionLabelRows, type SessionLabelRow } from './queries.js';
import { shapeResult, type ExploreLabels } from './results.js';
import { readMarkers } from './markers.js';
import { UserLimiter } from './user-limiter.js';
import { finishedStandings, type ResolvedPicks } from './picks.js';
import { ResultCache, stableKey } from './result-cache.js';
import type { StandingRow } from '../overlays/metrics/aliases.js';

export type PoolFactory = (config: PoolConfig) => Pool;

/** The sessions a query may read, each with the caller's cars in it. */
export type ExploreAccess = ReadonlyMap<string, CarRestriction>;
/** Each session's resolved car picks, when the query picks cars. */
export type ExplorePicks = ReadonlyMap<string, ResolvedPicks>;

/**
 * The Data Explorer's queries (Docs/Specs/data-explorer-view.md §2) on a pool of their own with a long statement
 * timeout, so an ad-hoc query can neither starve the persistence writer nor the metrics. Runs only on request, never on
 * the live path; each user runs a few at a time. A cancelled statement is MetricError('timeout'), an outage
 * MetricError('unavailable').
 */
/** Which sessions are live and how far each kind of their rows has been written (Docs/Specs/live-session-charts.md §2). */
export interface ExploreLive {
  isLive: (sessionKey: string) => boolean;
  versionsOf: (sessionKey: string) => ExploreVersions | undefined;
  stop?: () => void;
}

const NOTHING_LIVE: ExploreLive = { isLive: () => false, versionsOf: () => undefined };

export class ExploreService {
  private readonly pool: Pool;
  /** Queries over a live session: a short timeout, as they run again and again. */
  private readonly livePool: Pool;
  private readonly limiter: UserLimiter;
  private readonly cache: ResultCache<ExploreResult>;
  private live: ExploreLive = NOTHING_LIVE;
  readonly limits: ExploreLimits;

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    config: ExploreConfig,
    factory: PoolFactory = (c) => new pg.Pool(c),
  ) {
    const { timeoutMs, perUser, live, ...limits } = config;
    this.limits = { ...limits, sampleRefetchMs: live.sampleRefetchMs };
    this.limiter = new UserLimiter(perUser);
    this.cache = new ResultCache(live.cacheEntries);
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: timeoutMs,
      max: 4,
    });
    this.livePool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: live.timeoutMs,
      max: 2,
    });
    // An idle client erroring (e.g. the database restarted) must not crash the server.
    for (const pool of [this.pool, this.livePool]) {
      pool.on('error', (err) => this.logger.warn('Explore pool error', { error: String(err) }));
    }
  }

  /** Tells the service which sessions are live and their data versions; until then nothing is. */
  attachLive(live: ExploreLive): void {
    this.live = live;
  }

  catalogue(): ExploreCatalogue {
    return catalogue(this.limits);
  }

  /** A session's standings at its end, for relative car picks. */
  finishedStandings(sessionKey: string): Promise<StandingRow[]> {
    return this.guard(() => finishedStandings(this.pool, sessionKey));
  }

  /** The newest sessions the viewer may see. */
  sessions(limit: number, viewer: SessionViewer): Promise<SessionSummary[]> {
    return this.guard(() => listSessions(this.pool, limit, viewer));
  }

  /**
   * Runs a validated query over sessions the caller may see, with its car picks resolved in each. A result over a live
   * session says so, with the versions of the kinds it read; until one of them moves, viewers who ask the same share
   * it, and only a run that is not shared counts against the caller's limit.
   */
  run(
    userId: number,
    query: ExploreQuery,
    access: ExploreAccess,
    picks?: ExplorePicks,
  ): Promise<ExploreResult> {
    const kinds = kindsOf(query);
    const versions: Record<string, ExploreVersions> = {};
    for (const key of access.keys()) {
      if (!this.live.isLive(key)) continue;
      const all = this.live.versionsOf(key) ?? {};
      versions[key] = Object.fromEntries(kinds.map((k) => [k, all[k] ?? 0]));
    }
    const key = stableKey({ query, access, picks, versions });
    return this.cache.get(key, () =>
      this.limiter.run(userId, () =>
        this.guard(() => this.execute(query, access, picks, versions)),
      ),
    );
  }

  async stop(): Promise<void> {
    this.live.stop?.();
    await Promise.all([this.pool.end().catch(() => {}), this.livePool.end().catch(() => {})]);
  }

  private async execute(
    query: ExploreQuery,
    access: ExploreAccess,
    picks: ExplorePicks | undefined,
    versions: Record<string, ExploreVersions>,
  ): Promise<ExploreResult> {
    const live = Object.keys(versions).length > 0;
    const pool = live ? this.livePool : this.pool;
    const started = Date.now();
    const sessions = [...access.keys()];
    const spec = SOURCES[query.source];
    const rolledUp = spec.rollup ? await rolledUpSessions(pool, sessions) : new Set<string>();
    const picked = picks ? new Map([...picks].map(([k, p]) => [k, p.cars])) : undefined;
    const built = buildExploreQuery(
      query,
      { sessions, cars: access, rolledUp, picks: picked },
      this.limits,
    );
    const { rows } = await pool.query(built.text, built.values);

    const dims = built.dimensions;
    const needTargets = dims.some((d) => d === 'driver' || d === 'car' || d === 'class');
    const [targets, sessionRows] = await Promise.all([
      needTargets
        ? Promise.all(sessions.map(async (k) => [k, await listSessionTargets(pool, k)] as const))
        : Promise.resolve([] as (readonly [string, SessionTargets])[]),
      dims.includes('session')
        ? sessionLabelRows(pool, sessions)
        : Promise.resolve([] as SessionLabelRow[]),
    ]);

    const labels = { targets: new Map(targets), sessions: sessionRows };
    const shaped = shapeResult(built, rows, sessions, labels, this.limits, picks);
    if (shaped.shape === 'series') {
      const scope = { sessions, cars: access, rolledUp, picks: picked };
      if (query.reference) await this.addReference(pool, shaped.series, query, scope, labels);
      if (query.markers && (query.axis === 'lap' || query.axis === 'lapDistance')) {
        shaped.markers = await readMarkers(
          pool,
          query.markers,
          carsOfLines(shaped.series, sessions, built.dimensions, picks),
          query.axis,
        );
      }
    }

    const field = spec.fields[query.field];
    const carData = 'carData' in field && field.carData === true;
    return {
      ...shaped,
      unresolved: picks ? [...picks.values()].flatMap((p) => p.unresolved) : [],
      live,
      versions,
      carDataLimited: carData && [...access.values()].some((cars) => cars !== 'all'),
      sessions,
      ms: Date.now() - started,
    };
  }

  /**
   * Each line's level by the query's reference (Docs/Specs/live-session-charts.md §1): the same query without its axis,
   * grouped the same way, with the reference's aggregation. A line with no level gets null.
   */
  private async addReference(
    pool: Pool,
    series: ExploreSeries[],
    query: ExploreQuery,
    scope: ExploreScope,
    labels: ExploreLabels,
  ): Promise<void> {
    const {
      axis: _a,
      rolling: _r,
      cumulative: _c,
      topK: _t,
      markers: _m,
      reference,
      ...rest
    } = query;
    const ref: ExploreQuery = { ...rest, aggregation: reference!.aggregation };
    if (reference!.p !== undefined) ref.p = reference!.p;
    else delete ref.p;
    const built = buildExploreQuery(ref, scope, this.limits);
    const { rows } = await pool.query(built.text, built.values);
    const shaped = shapeResult(built, rows, scope.sessions, labels, this.limits);
    const key = (groups: readonly ExploreGroupValue[]) => JSON.stringify(groups.map((g) => g.id));
    const levels =
      shaped.shape === 'rows'
        ? new Map(shaped.rows.map((r) => [key(r.groups), r.value]))
        : new Map([[key([]), shaped.shape === 'value' ? shaped.value : null]]);
    for (const line of series) line.reference = levels.get(key(line.groups)) ?? null;
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      // 57014 is a cancelled statement: a pool's statement timeout.
      if ((err as { code?: string }).code === '57014') {
        throw new MetricError(
          'timeout',
          'The query took too long: narrow it to fewer sessions, groups or a shorter window',
        );
      }
      throw toMetricError(err);
    }
  }
}

/**
 * The cars a series' markers are for, in each session: the cars its picks named, else the cars of its car lines.
 */
export function carsOfLines(
  series: readonly ExploreSeries[],
  sessions: readonly string[],
  dimensions: readonly ExploreDimension[],
  picks?: ExplorePicks,
): Map<string, number[]> {
  if (picks)
    return new Map(
      [...picks].filter(([, p]) => p.cars.length > 0).map(([k, p]) => [k, [...p.cars]]),
    );
  const sessionAt = dimensions.indexOf('session');
  const cars = new Map<string, number[]>();
  for (const line of series) {
    if (line.carIdx === undefined) continue;
    const key = sessionAt >= 0 ? (line.groups[sessionAt].id ?? sessions[0]) : sessions[0];
    const list = cars.get(key) ?? [];
    if (!list.includes(line.carIdx)) list.push(line.carIdx);
    cars.set(key, list);
  }
  return cars;
}
