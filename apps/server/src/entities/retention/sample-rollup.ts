import pg from 'pg';
import type { Pool, PoolClient, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import { foldSessionSamples, newSampleState, readCarClasses, seriesOf } from './sample-series.js';
import { multiInsert } from '../../utils/pg-writer.utils.js';
import {
  BUCKET_COLUMNS,
  CAR_STATS_SQL,
  TELEMETRY_STATS_SQL,
  bucketRows,
} from '../../utils/sample-rollup.utils.js';

export type PoolFactory = (config: PoolConfig) => Pool;

export interface SampleRollupDeps {
  /** The live sessions: never rolled up. */
  liveKeys: () => string[];
}

export interface SampleRollupOptions {
  /** Between sweeps. */
  sweepMs: number;
  /** Sessions rolled up per sweep at most. */
  batch: number;
  /** After `ended_at`, so the persistence queue has flushed the session's last samples. */
  settleMs: number;
  /** Without a sample for this long, a session that never got `session_end` counts as finished. */
  quietMs: number;
}

export const ROLLUP_DEFAULTS: SampleRollupOptions = {
  sweepMs: 10 * 60_000,
  batch: 10,
  settleMs: 5 * 60_000,
  quietMs: 60 * 60_000,
};

/** Points written per INSERT: 16 columns each, well under PostgreSQL's 65,535 parameters. */
const INSERT_BATCH = 1_000;

/** The raw rows changed since they were read (late samples): the rollup is retried by the next sweep. */
export class RollupMismatchError extends Error {
  constructor(
    sessionKey: string,
    read: { car: number; telemetry: number },
    now: { car: number; telemetry: number },
  ) {
    super(
      `Samples of ${sessionKey} changed while rolling up (car ${read.car} → ${now.car}, telemetry ${read.telemetry} → ${now.telemetry})`,
    );
  }
}

/**
 * Rolls each finished session's raw samples up into its long-term form (Docs/Specs/data-retention.md §2): the explorer's
 * 0.1-lap points (`car_sample_buckets`) and count, sum, min and max per field for metrics (`car_sample_stats`,
 * `telemetry_sample_stats`), then marks it with `sessions.samples_rolled_up_at`. One transaction per session: a failure
 * changes nothing and the next sweep retries. Runs in the background on a pool of its own, never on the live path.
 */
export class SampleRollup {
  private readonly pool: Pool;
  private readonly opts: SampleRollupOptions;
  private timer: NodeJS.Timeout | undefined;
  private sweeping: Promise<void> | null = null;

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    private readonly deps: SampleRollupDeps,
    opts: Partial<SampleRollupOptions> = {},
    factory: PoolFactory = (config) => new pg.Pool(config),
  ) {
    this.opts = { ...ROLLUP_DEFAULTS, ...opts };
    // A long race's GROUP BY runs in the background, so it may take longer than a page's reads.
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 60_000,
      max: 2,
    });
    this.pool.on('error', (err) =>
      this.logger.warn('Sample rollup pool error', { error: String(err) }),
    );
  }

  /** A sweep now, then every `sweepMs`. */
  start(): void {
    if (this.timer) return;
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), this.opts.sweepMs);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.sweeping;
    await this.pool.end().catch(() => {});
  }

  /** Rolls up the finished sessions waiting for it, a batch at a time; one sweep runs at once. */
  sweep(): Promise<void> {
    this.sweeping ??= this.runSweep().finally(() => {
      this.sweeping = null;
    });
    return this.sweeping;
  }

  private async runSweep(): Promise<void> {
    let keys: string[];
    try {
      keys = await this.candidates();
    } catch (err) {
      this.logger.warn('Sample rollup could not list sessions', { error: String(err) });
      return;
    }
    for (const sessionKey of keys) {
      try {
        await this.rollUp(sessionKey);
        this.logger.info('Rolled up session samples', { sessionKey });
      } catch (err) {
        this.logger.warn('Sample rollup failed; retried next sweep', {
          sessionKey,
          error: String(err),
        });
      }
    }
  }

  /** Finished sessions not rolled up yet, oldest first: settled after `ended_at`, or quiet and never ended. */
  async candidates(): Promise<string[]> {
    const { rows } = await this.pool.query(
      `SELECT s.session_key FROM sessions s
        WHERE s.samples_rolled_up_at IS NULL
          AND NOT (s.session_key = ANY($1::text[]))
          AND (s.ended_at < now() - make_interval(secs => $2)
               OR (s.ended_at IS NULL
                   AND s.started_at < now() - make_interval(secs => $3)
                   AND NOT EXISTS (SELECT 1 FROM car_samples c
                                    WHERE c.session_key = s.session_key AND c.ts > now() - make_interval(secs => $3))
                   AND NOT EXISTS (SELECT 1 FROM telemetry_samples t
                                    WHERE t.session_key = s.session_key AND t.ts > now() - make_interval(secs => $3))))
        ORDER BY s.started_at
        LIMIT $4`,
      [this.deps.liveKeys(), this.opts.settleMs / 1000, this.opts.quietMs / 1000, this.opts.batch],
    );
    return rows.map((r: { session_key: string }) => r.session_key);
  }

  /**
   * One session: its points built with the explorer's own fold, then in one transaction the old rollup rows replaced,
   * the stats computed from the raw rows, the raw counts checked against what was read, and the session marked.
   */
  async rollUp(sessionKey: string): Promise<void> {
    const carClasses = await readCarClasses(this.pool, sessionKey);
    const state = newSampleState();
    const carRead = await foldSessionSamples(this.pool, sessionKey, false, state, carClasses);
    const rows = bucketRows(sessionKey, seriesOf(state));
    const telemetryRead = await this.count(this.pool, 'telemetry_samples', sessionKey);

    const client = await this.pool.connect();
    try {
      // One snapshot for the check and the stats: rows landing meanwhile are seen by neither.
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const now = {
        car: await this.count(client, 'car_samples', sessionKey),
        telemetry: await this.count(client, 'telemetry_samples', sessionKey),
      };
      if (now.car !== carRead || now.telemetry !== telemetryRead) {
        throw new RollupMismatchError(sessionKey, { car: carRead, telemetry: telemetryRead }, now);
      }
      for (const table of ['car_sample_buckets', 'car_sample_stats', 'telemetry_sample_stats']) {
        await client.query(`DELETE FROM ${table} WHERE session_key = $1`, [sessionKey]);
      }
      for (let i = 0; i < rows.length; i += INSERT_BATCH) {
        const { text, values } = multiInsert(
          'car_sample_buckets',
          [...BUCKET_COLUMNS],
          rows.slice(i, i + INSERT_BATCH),
        );
        await client.query(text, values);
      }
      await client.query(CAR_STATS_SQL, [sessionKey]);
      await client.query(TELEMETRY_STATS_SQL, [sessionKey]);
      await client.query(
        'UPDATE sessions SET samples_rolled_up_at = now() WHERE session_key = $1',
        [sessionKey],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  private async count(db: Pool | PoolClient, table: string, sessionKey: string): Promise<number> {
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM ${table} WHERE session_key = $1`,
      [sessionKey],
    );
    return rows[0]?.n ?? 0;
  }
}
