import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { ExploreCatalogue, ExploreLimits, ExploreQuery, ExploreResult } from '@iracing-engineer/types';
import type { ExploreConfig } from '../../types/config.js';
import { MetricError } from '../../types/metrics.js';
import { SOURCES } from '../../utils/metrics-whitelist.utils.js';
import { buildExploreQuery } from '../../utils/explore-query.utils.js';
import { catalogue } from '../../utils/explore-whitelist.utils.js';
import type { CarRestriction } from '../../utils/metrics-query.utils.js';
import { toMetricError } from '../metrics/errors.js';
import { listSessions, listSessionTargets, type SessionSummary, type SessionTargets } from '../metrics/queries.js';
import type { SessionViewer } from '../session-access.js';
import { rolledUpSessions, sessionLabelRows, type SessionLabelRow } from './queries.js';
import { shapeResult } from './results.js';
import { UserLimiter } from './user-limiter.js';
import { finishedStandings, type ResolvedPicks } from './picks.js';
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
export class ExploreService {
  private readonly pool: Pool;
  private readonly limiter: UserLimiter;
  readonly limits: ExploreLimits;

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    config: ExploreConfig,
    factory: PoolFactory = (c) => new pg.Pool(c),
  ) {
    const { timeoutMs, perUser, ...limits } = config;
    this.limits = limits;
    this.limiter = new UserLimiter(perUser);
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: timeoutMs,
      max: 4,
    });
    // An idle client erroring (e.g. the database restarted) must not crash the server.
    this.pool.on('error', (err) => this.logger.warn('Explore pool error', { error: String(err) }));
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

  /** Runs a validated query over sessions the caller may see, with its car picks resolved in each. */
  run(userId: number, query: ExploreQuery, access: ExploreAccess, picks?: ExplorePicks): Promise<ExploreResult> {
    return this.limiter.run(userId, () => this.guard(() => this.execute(query, access, picks)));
  }

  async stop(): Promise<void> {
    await this.pool.end().catch(() => {});
  }

  private async execute(query: ExploreQuery, access: ExploreAccess, picks?: ExplorePicks): Promise<ExploreResult> {
    const started = Date.now();
    const sessions = [...access.keys()];
    const spec = SOURCES[query.source];
    const rolledUp = spec.rollup ? await rolledUpSessions(this.pool, sessions) : new Set<string>();
    const picked = picks ? new Map([...picks].map(([k, p]) => [k, p.cars])) : undefined;
    const built = buildExploreQuery(query, { sessions, cars: access, rolledUp, picks: picked }, this.limits);
    const { rows } = await this.pool.query(built.text, built.values);

    const dims = built.dimensions;
    const needTargets = dims.some((d) => d === 'driver' || d === 'car' || d === 'class');
    const [targets, sessionRows] = await Promise.all([
      needTargets
        ? Promise.all(sessions.map(async (k) => [k, await listSessionTargets(this.pool, k)] as const))
        : Promise.resolve([] as (readonly [string, SessionTargets])[]),
      dims.includes('session') ? sessionLabelRows(this.pool, sessions) : Promise.resolve([] as SessionLabelRow[]),
    ]);

    const field = spec.fields[query.field];
    const carData = 'carData' in field && field.carData === true;
    return {
      ...shapeResult(built, rows, sessions, { targets: new Map(targets), sessions: sessionRows }, this.limits, picks),
      unresolved: picks ? [...picks.values()].flatMap((p) => p.unresolved) : [],
      carDataLimited: carData && [...access.values()].some((cars) => cars !== 'all'),
      sessions,
      ms: Date.now() - started,
    };
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      // 57014 is a cancelled statement: the explorer pool's timeout.
      if ((err as { code?: string }).code === '57014') {
        throw new MetricError('timeout', 'The query took too long: narrow it to fewer sessions, groups or a shorter window');
      }
      throw toMetricError(err);
    }
  }
}
