import type { NamespacedLogger } from '@tkottke90/logger';
import type { ClientDao } from '../dao/clients.dao.js';

export interface ClientLastSeenOptions {
  /** How often seen clients are written; each client at most once per flush. */
  flushMs?: number;
}

/**
 * When each desktop client was last seen (Docs/Specs/preferences.md §1). Camera presence is polled every second; this
 * keeps the newest sighting per client in memory and writes them to PostgreSQL at most once a minute, off the poll's
 * path. A failed write is logged and the sightings are kept for the next flush, so an outage only delays them.
 */
export class ClientLastSeen {
  private readonly pending = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private readonly flushMs: number;

  constructor(
    private readonly dao: Pick<ClientDao, 'touchLastSeen'>,
    private readonly logger: NamespacedLogger,
    opts: ClientLastSeenOptions = {},
  ) {
    this.flushMs = opts.flushMs ?? 60_000;
  }

  /** The clients the presence poll found, at `at` (ms). Never throws. */
  seen(clientIds: readonly string[], at: number): void {
    for (const id of clientIds) this.pending.set(id, Math.max(at, this.pending.get(id) ?? 0));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.flushMs);
    this.timer.unref?.();
  }

  /** Writes what was seen since the last flush. One flush runs at a time; a call during one waits for it. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.write().finally(() => (this.flushing = null));
    return this.flushing;
  }

  /** Stops the timer and writes what is left once. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
  }

  private async write(): Promise<void> {
    if (this.pending.size === 0) return;
    const batch = new Map(this.pending);
    this.pending.clear();
    // One statement per sighting time: the clients the poll saw together share it.
    const byTime = new Map<number, string[]>();
    for (const [id, at] of batch) byTime.set(at, [...(byTime.get(at) ?? []), id]);
    try {
      for (const [at, ids] of byTime) await this.dao.touchLastSeen(ids, new Date(at));
    } catch (err) {
      for (const [id, at] of batch) this.pending.set(id, Math.max(at, this.pending.get(id) ?? 0));
      this.logger.warn('Recording when clients were last seen failed', {
        clients: batch.size,
        error: String(err),
      });
    }
  }
}
