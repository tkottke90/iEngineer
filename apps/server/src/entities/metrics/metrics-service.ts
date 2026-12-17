import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { MetricRow, MetricResult, MetricSeriesResult, MetricTarget } from '../../types/metrics.js';
import { evaluate, evaluateSeries } from './evaluate.js';
import { listSessions, listSessionTargets, type SessionSummary, type SessionTargets } from './queries.js';
import {
  cloneMetric,
  createMetric,
  deleteMetric,
  getMetric,
  listMetrics,
  seedBuiltins,
  updateMetric,
  type MetricInput
} from './store.js';
import { toMetricError } from './errors.js';
import type { SessionViewer } from '../session-access.js';
import type { CarRestriction } from '../../utils/metrics-query.utils.js';
import { drivingTimeByDriver, type DrivingTime } from '../car-queries.js';

export type PoolFactory = (config: PoolConfig) => Pool;

const MAX_SEED_RETRY_MS = 30_000;

/**
 * Configurable metrics (Docs/Specs/server-metrics.md) on a pool of their own, two connections with a 3 s statement
 * timeout, so a slow metric can never starve the persistence writer. Runs only on request, never on the live path.
 * A database outage becomes MetricError('unavailable').
 */
export class MetricsService {
  private readonly pool: Pool;
  private seedTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    /** The session the server is receiving right now, if any. */
    readonly liveSessionKey: () => string | null,
    factory: PoolFactory = (config) => new pg.Pool(config)
  ) {
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2
    });
    // An idle client erroring (e.g. the database restarted) must not crash the server.
    this.pool.on('error', (err) => this.logger.warn('Metrics pool error', { error: String(err) }));
  }

  list(): Promise<MetricRow[]> {
    return this.run(() => listMetrics(this.pool));
  }

  get(id: number): Promise<MetricRow> {
    return this.run(() => getMetric(this.pool, id));
  }

  create(input: MetricInput): Promise<MetricRow> {
    return this.run(() => createMetric(this.pool, input));
  }

  update(id: number, input: MetricInput): Promise<MetricRow> {
    return this.run(() => updateMetric(this.pool, id, input));
  }

  delete(id: number): Promise<void> {
    return this.run(() => deleteMetric(this.pool, id));
  }

  clone(id: number): Promise<MetricRow> {
    return this.run(() => cloneMetric(this.pool, id));
  }

  /** The newest sessions the viewer may see. */
  sessions(limit: number, viewer: SessionViewer = 'all'): Promise<SessionSummary[]> {
    return this.run(() => listSessions(this.pool, limit, viewer));
  }

  targets(sessionKey: string): Promise<SessionTargets> {
    return this.run(() => listSessionTargets(this.pool, sessionKey));
  }

  /** How long each driver has had the car, most first; an open occupancy counts up to now. */
  drivingTime(sessionKey: string, carIdx: number): Promise<DrivingTime[]> {
    return this.run(() => drivingTimeByDriver(this.pool, sessionKey, carIdx));
  }

  /** A value, or a series when the definition's shape says so. */
  evaluate(
    metric: MetricRow,
    sessionKey: string,
    target: MetricTarget,
    cars: CarRestriction = 'all'
  ): Promise<MetricResult | MetricSeriesResult> {
    return this.run<MetricResult | MetricSeriesResult>(() =>
      metric.definition.shape === 'series'
        ? evaluateSeries(this.pool, sessionKey, metric.definition, target, cars)
        : evaluate(this.pool, sessionKey, metric.definition, target, cars)
    );
  }

  /** Seeds the built-ins, retrying with backoff while PostgreSQL is unavailable. Never rejects. */
  async seed(attempt = 0): Promise<void> {
    if (this.stopped) return;
    try {
      await seedBuiltins(this.pool);
      this.logger.debug('Built-in metrics seeded');
    } catch (err) {
      if (this.stopped) return;
      const retryMs = Math.min(MAX_SEED_RETRY_MS, 2_000 * 2 ** attempt);
      this.logger.warn('Seeding built-in metrics failed; retrying', { error: String(err), retryMs });
      this.seedTimer = setTimeout(() => void this.seed(attempt + 1), retryMs);
      this.seedTimer.unref?.();
    }
  }

  /** Cancels a pending seed retry and closes the pool. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.seedTimer) clearTimeout(this.seedTimer);
    this.seedTimer = null;
    await this.pool.end().catch(() => {});
  }

  private async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw toMetricError(err);
    }
  }
}
