import { isBoundary, type PersistRecord } from '../types/persist-records.js';
import { SCHEMA_NOT_READY, sqlStateOf } from '../utils/sql-errors.utils.js';

/**
 * Bounded, in-memory persistence queue. Keeps database writes off the
 * analysis path: `enqueue` is O(1) and never awaits; a timer flushes batches
 * to the writer.
 *
 * Drop policy (provisional, see Docs/plans/reset-baseline.md):
 * - Boundary records (sessions, laps, pit stops) and samples are queued
 *   separately and flushed boundary-first.
 * - When a queue is full the OLDEST entry of that queue is dropped and counted.
 * - Connection/availability failures requeue the batch; data errors (SQLSTATE
 *   class 22/23/42, except a missing table or column) drop it, so one bad row cannot block the queue forever.
 * - `stop()` drains: it writes batch after batch until the queue is empty, a
 *   write fails with a connection error, or the deadline passes, and reports
 *   what was left (Docs/Specs/persistence-shutdown-drain.md).
 */
export type BatchWriter = (batch: PersistRecord[]) => Promise<void>;

export interface PersistenceStats {
  queued: number;
  queuedBoundary: number;
  queuedSamples: number;
  written: number;
  dropped: number;
  lastError: string | null;
  lastErrorAt: number | null;
  lastFlushAt: number | null;
  /** True when the last flush attempt succeeded (or nothing has failed yet). */
  healthy: boolean;
}

/** What one flush did: nothing queued, batch written, batch dropped (data error), or batch put back (outage). */
export type FlushOutcome = 'idle' | 'written' | 'dropped' | 'requeued';

export interface DrainResult {
  /** Records written during the drain. */
  written: number;
  left: { boundary: number; samples: number };
  reason: 'drained' | 'write_failed' | 'deadline';
}

export interface QueueOptions {
  maxBoundary?: number;
  maxSamples?: number;
  batchSize?: number;
  flushMs?: number;
  /**
   * After a batch is committed, never after one is dropped or put back: its rows are in PostgreSQL now. A throw is
   * swallowed, so a listener cannot turn a written batch into a retry.
   */
  onWritten?: (batch: readonly PersistRecord[]) => void;
}

/** A data error drops the batch; a schema that is not migrated yet leaves the records fine, so the batch is retried. */
export function isDataError(err: unknown): boolean {
  const state = sqlStateOf(err);
  return state !== null && /^(22|23|42)/.test(state) && !SCHEMA_NOT_READY.has(state);
}

export class PersistenceQueue {
  private boundary: PersistRecord[] = [];
  private samples: PersistRecord[] = [];
  private running: Promise<FlushOutcome> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private written = 0;
  private dropped = 0;
  private lastError: string | null = null;
  private lastErrorAt: number | null = null;
  private lastFlushAt: number | null = null;
  private healthy = true;
  private readonly opts: Required<QueueOptions>;

  constructor(
    private readonly writer: BatchWriter,
    opts: QueueOptions = {},
  ) {
    this.opts = {
      maxBoundary: opts.maxBoundary ?? 2_000,
      maxSamples: opts.maxSamples ?? 10_000,
      batchSize: opts.batchSize ?? 500,
      flushMs: opts.flushMs ?? 1_000,
      onWritten: opts.onWritten ?? (() => {}),
    };
  }

  enqueue(record: PersistRecord): void {
    const [queue, max] = isBoundary(record)
      ? [this.boundary, this.opts.maxBoundary]
      : [this.samples, this.opts.maxSamples];
    queue.push(record);
    while (queue.length > max) {
      queue.shift();
      this.dropped++;
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.opts.flushMs);
    this.timer.unref?.();
  }

  /**
   * Stop the timer, then drain: wait for a running flush and write batch after batch until the queue is empty, a write
   * fails with a connection error, or `deadlineMs` passes. A batch that has started always finishes.
   */
  async stop({ deadlineMs }: { deadlineMs: number }): Promise<DrainResult> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;

    const writtenBefore = this.written;
    let last: FlushOutcome | undefined = this.running ? await this.running : undefined;
    const deadline = Date.now() + deadlineMs;
    let reason: DrainResult['reason'];
    for (;;) {
      if (this.boundary.length === 0 && this.samples.length === 0) {
        reason = 'drained';
        break;
      }
      if (last === 'requeued') {
        reason = 'write_failed';
        break;
      }
      if (Date.now() >= deadline) {
        reason = 'deadline';
        break;
      }
      last = await this.flush();
    }

    return {
      written: this.written - writtenBefore,
      left: { boundary: this.boundary.length, samples: this.samples.length },
      reason,
    };
  }

  /** Write one batch. While a flush is running, returns that flush instead of starting another. */
  flush(): Promise<FlushOutcome> {
    if (this.running) return this.running;
    this.running = this.writeBatch().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async writeBatch(): Promise<FlushOutcome> {
    if (this.boundary.length === 0 && this.samples.length === 0) return 'idle';
    const fromBoundary = this.boundary.splice(0, this.opts.batchSize);
    const fromSamples = this.samples.splice(0, this.opts.batchSize - fromBoundary.length);
    const batch = [...fromBoundary, ...fromSamples];
    try {
      await this.writer(batch);
      this.written += batch.length;
      this.healthy = true;
      this.lastFlushAt = Date.now();
      try {
        this.opts.onWritten(batch);
      } catch {
        // The batch is written; a listener's failure is its own.
      }
      return 'written';
    } catch (err) {
      this.healthy = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.lastErrorAt = Date.now();
      if (isDataError(err)) {
        this.dropped += batch.length;
        return 'dropped';
      }
      // Put the batch back in front, then re-apply the bounds.
      this.boundary.unshift(...fromBoundary);
      this.samples.unshift(...fromSamples);
      for (const [q, max] of [
        [this.boundary, this.opts.maxBoundary],
        [this.samples, this.opts.maxSamples],
      ] as const) {
        while (q.length > max) {
          q.shift();
          this.dropped++;
        }
      }
      return 'requeued';
    }
  }

  stats(): PersistenceStats {
    return {
      queued: this.boundary.length + this.samples.length,
      queuedBoundary: this.boundary.length,
      queuedSamples: this.samples.length,
      written: this.written,
      dropped: this.dropped,
      lastError: this.lastError,
      lastErrorAt: this.lastErrorAt,
      lastFlushAt: this.lastFlushAt,
      healthy: this.healthy,
    };
  }
}
