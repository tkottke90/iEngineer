import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type {
  MetricRow,
  MetricResult,
  MetricSeriesResult,
  MetricTarget,
} from '../../types/metrics.js';
import { evaluate, evaluateSeries } from './evaluate.js';
import {
  listSessions,
  listSessionTargets,
  type SessionSummary,
  type SessionTargets,
} from './queries.js';
import {
  cloneMetric,
  createMetric,
  deleteMetric,
  getMetric,
  listMetrics,
  seedBuiltins,
  updateMetric,
  type MetricInput,
} from './store.js';
import { toMetricError } from './errors.js';
import type { SessionViewer } from '../session-access.js';
import type { CarRestriction } from '../../utils/metrics-query.utils.js';
import { drivingTimeByDriver, type DrivingTime } from '../car-queries.js';
import { MetricsConfigSchema, type MetricsConfig } from '../../types/config.js';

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
  private readonly listeners = new Set<(ownerId: number) => void>();

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    private readonly config: MetricsConfig = MetricsConfigSchema.parse(undefined),
    factory: PoolFactory = (config) => new pg.Pool(config),
  ) {
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2,
    });
    // An idle client erroring (e.g. the database restarted) must not crash the server.
    this.pool.on('error', (err) => this.logger.warn('Metrics pool error', { error: String(err) }));
  }

  /** Called with the owner's id after their metrics change, so their overlays pick the change up at once. */
  onChange(listener: (ownerId: number) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The built-ins and the user's own metrics. */
  list(userId: number): Promise<MetricRow[]> {
    return this.run(() => listMetrics(this.pool, userId));
  }

  /** A built-in or one of the user's own metrics. */
  get(userId: number, id: number): Promise<MetricRow> {
    return this.run(() => getMetric(this.pool, id, userId));
  }

  create(userId: number, input: MetricInput): Promise<MetricRow> {
    return this.changed(userId, () =>
      createMetric(this.pool, userId, input, this.config.maxPerUser),
    );
  }

  update(userId: number, id: number, input: MetricInput): Promise<MetricRow> {
    return this.changed(userId, () => updateMetric(this.pool, userId, id, input));
  }

  delete(userId: number, id: number): Promise<void> {
    return this.changed(userId, () => deleteMetric(this.pool, userId, id));
  }

  clone(userId: number, id: number): Promise<MetricRow> {
    return this.changed(userId, () => cloneMetric(this.pool, userId, id, this.config.maxPerUser));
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
    cars: CarRestriction = 'all',
  ): Promise<MetricResult | MetricSeriesResult> {
    return this.run<MetricResult | MetricSeriesResult>(() =>
      metric.definition.shape === 'series'
        ? evaluateSeries(this.pool, sessionKey, metric.definition, target, cars)
        : evaluate(this.pool, sessionKey, metric.definition, target, cars),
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
      this.logger.warn('Seeding built-in metrics failed; retrying', {
        error: String(err),
        retryMs,
      });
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

  private async changed<T>(ownerId: number, fn: () => Promise<T>): Promise<T> {
    const result = await this.run(fn);
    for (const listener of this.listeners) {
      try {
        listener(ownerId);
      } catch (err) {
        this.logger.warn('A metrics change listener failed', { error: String(err) });
      }
    }
    return result;
  }

  private async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw toMetricError(err);
    }
  }
}
