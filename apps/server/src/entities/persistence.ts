import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { z } from 'zod';
import type { PipelineConfigSchema } from '../types/config.js';
import type { PersistRecord } from '../types/persist-records.js';
import { PersistenceQueue, type PersistenceStats } from './persistence-queue.js';
import { applyRetention, createPgWriter, unrolledPastRetention } from '../utils/pg-writer.utils.js';
import { startSampler, type SampleSource } from '../utils/sampler.utils.js';

export type PoolFactory = (config: PoolConfig) => Pool;

export type PersistenceConfig = z.infer<typeof PipelineConfigSchema>['persistence'];

export interface PersistenceStartOptions {
  /** The analysed cars of the live sessions to sample, each with its driver lookup (`CarTracker.occupantId`). */
  sources: () => readonly SampleSource[];
}

const RETENTION_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Owns the persistence pool, the queue, the 1 Hz sampler and the hourly retention job, wired as the hub's
 * `startPipeline()` wires them. PostgreSQL is never on the live path: `enqueue` never awaits, and an outage only
 * shows in `stats()` and `ping()`.
 */
export class Persistence {
  private readonly pool: Pool;
  private readonly queue: PersistenceQueue;
  private stopSampler: (() => void) | null = null;
  private retention: ReturnType<typeof setInterval> | null = null;
  private readonly written = new Set<(batch: readonly PersistRecord[]) => void>();

  constructor(
    connectionString: string,
    private readonly config: PersistenceConfig,
    private readonly logger: NamespacedLogger,
    factory: PoolFactory = (poolConfig) => new pg.Pool(poolConfig),
  ) {
    // A pool of its own, so a slow flush cannot starve request handlers.
    this.pool = factory({
      connectionString,
      // Fail fast when PostgreSQL is down instead of queueing forever; the
      // persistence queue retries on its own schedule.
      connectionTimeoutMillis: 3_000,
      statement_timeout: 10_000,
      max: 2,
    });
    // An idle client erroring (e.g. the server restarted) must not crash the server.
    this.pool.on('error', (err) =>
      this.logger.warn('PostgreSQL pool error', { error: String(err) }),
    );

    this.queue = new PersistenceQueue(createPgWriter(this.pool), {
      maxSamples: config.queueMax,
      maxBoundary: config.boundaryMax,
      flushMs: config.flushMs,
      onWritten: (batch) => {
        for (const listener of this.written) {
          try {
            listener(batch);
          } catch (err) {
            this.logger.error('A written-batch listener failed', { error: String(err) });
          }
        }
      },
    });
  }

  /**
   * Calls `listener` with each batch once it is committed (Docs/Specs/live-session-charts.md §2), so a reader that is
   * told about it finds the rows. Returns the unsubscribe.
   */
  onWritten(listener: (batch: readonly PersistRecord[]) => void): () => void {
    this.written.add(listener);
    return () => this.written.delete(listener);
  }

  enqueue(record: PersistRecord): void {
    this.queue.enqueue(record);
  }

  stats(): PersistenceStats {
    return this.queue.stats();
  }

  /** True when PostgreSQL answers `SELECT 1` within the timeout. */
  async ping(timeoutMs: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });

    try {
      return await Promise.race([this.pool.query('SELECT 1').then(() => true), timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Start flushing, sampling and retention. A second call does nothing. */
  start({ sources }: PersistenceStartOptions): void {
    if (this.stopSampler) return;

    this.queue.start();

    this.stopSampler = startSampler(
      sources,
      (sample) => this.queue.enqueue({ kind: 'sample', sample }),
      this.config.sampleHz,
    );

    // Once now, so old samples go at start rather than an hour in, then hourly.
    this.runRetention();
    this.retention = setInterval(() => this.runRetention(), RETENTION_INTERVAL_MS);
    this.retention.unref?.();
  }

  private runRetention(): void {
    const retentionDays = this.config.retentionDays;
    applyRetention(this.pool, retentionDays)
      .then(async (deleted) => {
        if (deleted) this.logger.info('Retention removed samples', { deleted, retentionDays });
        // Samples of a session that has not rolled up stay past the window, so nothing is lost; say which.
        const kept = await unrolledPastRetention(this.pool, retentionDays);
        if (kept.length)
          this.logger.warn('Retention kept samples of sessions not rolled up', {
            sessions: kept,
            retentionDays,
          });
      })
      .catch((err) => this.logger.warn('Retention failed', { error: String(err) }));
  }

  /** Stop sampling and retention, drain the queue within `shutdownDrainMs`, log what was left, then close the pool. */
  async stop(): Promise<void> {
    this.stopSampler?.();
    this.stopSampler = null;
    if (this.retention) clearInterval(this.retention);
    this.retention = null;

    const { written, left, reason } = await this.queue.stop({
      deadlineMs: this.config.shutdownDrainMs,
    });
    if (reason === 'drained') {
      this.logger.info('Persistence drained', { written });
    } else {
      this.logger.warn('Persistence stopped with unwritten records', {
        written,
        boundary: left.boundary,
        samples: left.samples,
        reason,
        lastError: this.queue.stats().lastError,
      });
    }
    await this.pool.end().catch(() => {});
  }
}
