import { isBoundary, type PersistRecord } from '../types/persist-records.js';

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
 *   class 22/23/42) drop it, so one bad row cannot block the queue forever.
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

export interface QueueOptions {
  maxBoundary?: number;
  maxSamples?: number;
  batchSize?: number;
  flushMs?: number;
}

export function isDataError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^(22|23|42)/.test(code);
}

export class PersistenceQueue {
  private boundary: PersistRecord[] = [];
  private samples: PersistRecord[] = [];
  private flushing = false;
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

  /** Stop the timer and make a final flush attempt. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
  }

  async flush(): Promise<void> {
    if (this.flushing) return;
    if (this.boundary.length === 0 && this.samples.length === 0) return;
    this.flushing = true;
    const fromBoundary = this.boundary.splice(0, this.opts.batchSize);
    const fromSamples = this.samples.splice(0, this.opts.batchSize - fromBoundary.length);
    const batch = [...fromBoundary, ...fromSamples];
    try {
      await this.writer(batch);
      this.written += batch.length;
      this.healthy = true;
      this.lastFlushAt = Date.now();
    } catch (err) {
      this.healthy = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.lastErrorAt = Date.now();
      if (isDataError(err)) {
        this.dropped += batch.length;
      } else {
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
      }
    } finally {
      this.flushing = false;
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
