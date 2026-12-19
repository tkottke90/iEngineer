import type { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { RedisService } from './redis-service.js';
import {
  entryTimestamp,
  parseEntries,
  payloadClient,
  type RawStreamEntry,
  type StreamEntry,
} from '../utils/stream-entries.utils.js';

export type StreamHandler = (payload: string, id: string) => Promise<void> | void;

export interface StreamHandlers {
  live: StreamHandler;
  session: StreamHandler;
  sessionEvent: StreamHandler;
  connectionEvent: StreamHandler;
}

export const STREAMS = {
  live: 'iracing:telemetry:live',
  session: 'iracing:telemetry:session',
  sessionEvent: 'iracing:events:session',
  connectionEvent: 'iracing:events:connection',
} as const satisfies Record<keyof StreamHandlers, string>;

const GROUP_SUFFIX: Record<keyof StreamHandlers, string> = {
  live: 'live-processor',
  session: 'session-processor',
  sessionEvent: 'session-event-processor',
  connectionEvent: 'connection-event-processor',
};

/** Groups pre-reset releases created. Nothing reads them; they are destroyed so they don't hold entries. */
const LEGACY_GROUPS: ReadonlyArray<{ stream: string; group: string }> = [
  { stream: STREAMS.session, group: 'hub:racing-engineer' },
  { stream: STREAMS.live, group: 'hub:racing-engineer' },
  { stream: STREAMS.live, group: 'hub:stream-engineer' },
];

/** Event streams replayed at startup, newest entry per client, so a restart starts from the current session. */
const SEEDED: ReadonlyArray<keyof StreamHandlers> = ['connectionEvent', 'sessionEvent'];

export interface StreamConsumerOptions {
  /** Group names are `<keyPrefix>:<processor>`. */
  keyPrefix: string;
  consumerName: string;
  /** Entries pending this long on another consumer are taken over at startup. */
  reclaimIdleMs?: number;
  /** Pending entries older than this are acked unprocessed: they are no longer live telemetry. */
  maxPendingAgeMs?: number;
  /** Handler attempts per entry before it is acked anyway, so one bad entry cannot block its stream. */
  maxAttempts?: number;
  blockMs?: number;
  batchSize?: number;
  /** How many recent entries the startup seed scans for each client's newest. */
  seedScan?: number;
  errorBackoffMs?: number;
  now?: () => number;
}

interface Pair {
  name: keyof StreamHandlers;
  stream: string;
  group: string;
  handler: StreamHandler;
}

/**
 * Reads the four telemetry streams through consumer groups (Docs/Specs/contracts/redis-streams.md). Every entry is
 * acked once its handler has run, so the pending list only holds what a crash interrupted. At startup that backlog
 * is processed before the seed and the live reads.
 */
export class StreamConsumer {
  private readonly opts: Required<StreamConsumerOptions>;
  private readonly pairs: Pair[];
  private aborted = false;
  private loops: Promise<void> | null = null;
  private loopConns: Redis[] = [];

  constructor(
    private readonly redis: RedisService,
    handlers: StreamHandlers,
    options: StreamConsumerOptions,
    private readonly logger: NamespacedLogger,
  ) {
    this.opts = {
      reclaimIdleMs: 30_000,
      maxPendingAgeMs: 60_000,
      maxAttempts: 3,
      blockMs: 100,
      batchSize: 100,
      seedScan: 20,
      errorBackoffMs: 1_000,
      now: Date.now,
      ...options,
    };

    this.pairs = (Object.keys(STREAMS) as Array<keyof StreamHandlers>).map((name) => ({
      name,
      stream: STREAMS[name],
      group: `${this.opts.keyPrefix}:${GROUP_SUFFIX[name]}`,
      handler: handlers[name],
    }));
  }

  /**
   * Prepares the groups, works through the backlog, seeds, then starts one read loop per stream. A Redis outage at
   * startup is logged and left to the loops, which retry.
   */
  async start(): Promise<void> {
    const cmd = this.redis.command;

    try {
      await this.setupGroups(cmd);
      for (const pair of this.pairs) await this.recoverPending(cmd, pair);
      for (const name of SEEDED) await this.seed(cmd, this.pair(name));
    } catch (err) {
      this.logger.error('Stream consumer setup failed; the read loops will retry', {
        error: String(err),
      });
    }

    // Setup waits for Redis, so a shutdown can land first.
    if (this.aborted) return;

    // A blocking XREADGROUP holds its connection, so each stream reads on its own.
    this.loopConns = this.pairs.map((pair) => this.redis.duplicate(`stream:${pair.name}`));
    this.loops = Promise.all(
      this.pairs.map((pair, i) => this.readLoop(this.loopConns[i], pair)),
    ).then(() => undefined);
  }

  /** Stops the read loops and waits for the entries in hand to finish. */
  async stop(): Promise<void> {
    this.aborted = true;
    // Disconnecting fails a read still waiting on Redis (during an outage it would wait for the retries to run out).
    this.loopConns.forEach((conn) => conn.disconnect());
    await this.loops;
  }

  private pair(name: keyof StreamHandlers): Pair {
    return this.pairs.find((p) => p.name === name)!;
  }

  private async setupGroups(cmd: Redis) {
    for (const { stream, group } of this.pairs) await createGroup(cmd, stream, group);

    for (const { stream, group } of LEGACY_GROUPS) {
      // Resolves 0 when the group does not exist; a missing stream is the only error, and it means nothing to remove.
      await cmd.xgroup('DESTROY', stream, group).catch(() => 0);
    }

    this.logger.info('Consumer groups ready', { groups: this.pairs.map((p) => p.group) });
  }

  /**
   * Takes over entries another consumer left pending, then works through this consumer's own pending list. Entries
   * stay pending only when a process died mid-entry, so the list is short.
   */
  private async recoverPending(cmd: Redis, pair: Pair) {
    const { stream, group } = pair;
    const { consumerName, reclaimIdleMs, batchSize } = this.opts;

    let cursor = '0-0';
    do {
      const [next] = (await cmd.xautoclaim(
        stream,
        group,
        consumerName,
        reclaimIdleMs,
        cursor,
        'COUNT',
        batchSize,
        'JUSTID',
      )) as [string, string[]];
      cursor = next;
    } while (cursor !== '0-0');

    let after = '0';
    let processed = 0;
    let dropped = 0;
    for (;;) {
      const raw = (await cmd.xreadgroup(
        'GROUP',
        group,
        consumerName,
        'COUNT',
        batchSize,
        'STREAMS',
        stream,
        after,
      )) as Array<[string, RawStreamEntry[]]> | null;
      const rawEntries = raw?.[0]?.[1] ?? [];
      if (rawEntries.length === 0) break;

      after = rawEntries[rawEntries.length - 1][0];
      // Trimmed messages have no payload; stale ones are no longer live telemetry. Neither is worth replaying.
      const keep = parseEntries(rawEntries).filter((e) => !this.isStale(e.id));
      const keepIds = new Set(keep.map((e) => e.id));

      for (const [id] of rawEntries) {
        if (keepIds.has(id)) continue;
        await cmd.xack(stream, group, id);
        dropped++;
      }

      for (const entry of keep) {
        await this.process(cmd, pair, entry);
        processed++;
      }
    }

    if (processed || dropped)
      this.logger.info('Recovered pending entries', { stream, processed, dropped });
  }

  private isStale(id: string): boolean {
    const ts = entryTimestamp(id);
    return ts === null || this.opts.now() - ts > this.opts.maxPendingAgeMs;
  }

  /** Replays each client's newest entry, oldest first, so the baseline does not depend on which client wrote last. */
  private async seed(cmd: Redis, pair: Pair) {
    const raw = (await cmd.xrevrange(
      pair.stream,
      '+',
      '-',
      'COUNT',
      this.opts.seedScan,
    )) as RawStreamEntry[];

    const seen = new Set<string>();
    const newest: StreamEntry[] = [];
    for (const entry of parseEntries(raw)) {
      const client = payloadClient(entry.payload);
      if (seen.has(client)) continue;

      seen.add(client);
      newest.push(entry);
    }

    for (const entry of newest.reverse()) await this.runHandler(pair, entry);
  }

  private async readLoop(conn: Redis, pair: Pair) {
    const { stream, group } = pair;
    const { consumerName, blockMs, batchSize, errorBackoffMs } = this.opts;

    try {
      while (!this.aborted) {
        try {
          const raw = (await conn.xreadgroup(
            'GROUP',
            group,
            consumerName,
            'COUNT',
            batchSize,
            'BLOCK',
            blockMs,
            'STREAMS',
            stream,
            '>',
          )) as Array<[string, RawStreamEntry[]]> | null;
          if (!raw) continue;

          for (const entry of parseEntries(raw[0]?.[1] ?? [])) {
            await this.process(this.redis.command, pair, entry);
          }
        } catch (err) {
          if (this.aborted) break;

          const message = err instanceof Error ? err.message : String(err);
          // The group vanished (Redis restarted without persistence, or the key was deleted): recreate it.
          if (message.includes('NOGROUP')) {
            try {
              await createGroup(this.redis.command, stream, group);
              this.logger.warn('Consumer group recreated', { stream, group });
              continue;
            } catch (createErr) {
              this.logger.error('Could not recreate consumer group', {
                stream,
                group,
                error: String(createErr),
              });
            }
          }

          this.logger.error('XREADGROUP failed', {
            stream,
            group,
            error: message,
            retryInMs: errorBackoffMs,
          });
          await new Promise((resolve) => setTimeout(resolve, errorBackoffMs));
        }
      }
    } finally {
      conn.disconnect();
    }
  }

  /** Runs the handler, then acks: an entry that keeps failing is dropped rather than left pending. */
  private async process(cmd: Redis, pair: Pair, entry: StreamEntry) {
    await this.runHandler(pair, entry);
    await cmd.xack(pair.stream, pair.group, entry.id);
  }

  private async runHandler(pair: Pair, entry: StreamEntry) {
    for (let attempt = 1; attempt <= this.opts.maxAttempts; attempt++) {
      try {
        await pair.handler(entry.payload, entry.id);
        return;
      } catch (err) {
        if (attempt === this.opts.maxAttempts) {
          this.logger.error('Dropping entry after repeated handler failures', {
            stream: pair.stream,
            id: entry.id,
            attempts: attempt,
            error: String(err),
          });
        }
      }
    }
  }
}

async function createGroup(cmd: Redis, stream: string, group: string) {
  try {
    await cmd.xgroup('CREATE', stream, group, '$', 'MKSTREAM');
  } catch (err) {
    if (err instanceof Error && err.message.includes('BUSYGROUP')) return;
    throw err;
  }
}
