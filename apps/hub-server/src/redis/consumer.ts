import type Redis from 'ioredis';
import { logger } from '../logger.js';

const CONSUMER_NAME = 'hub-server-1';

const STREAMS = {
  live: 'iracing:telemetry:live',
  session: 'iracing:telemetry:session',
  sessionEvent: 'iracing:events:session',
  connectionEvent: 'iracing:events:connection',
} as const;

const GROUPS = {
  live: 'hub:live-processor',
  session: 'hub:session-processor',
  sessionEvent: 'hub:session-event-processor',
  connectionEvent: 'hub:connection-event-processor',
} as const;

/**
 * Consumer groups created by pre-reset releases for the Racing/Stream Engineer.
 * Nothing reads them any more; they are destroyed on startup so stale groups
 * don't linger on the telemetry streams.
 */
const LEGACY_GROUPS: ReadonlyArray<{ stream: string; group: string }> = [
  { stream: STREAMS.session, group: 'hub:racing-engineer' },
  { stream: STREAMS.live, group: 'hub:racing-engineer' },
  { stream: STREAMS.live, group: 'hub:stream-engineer' },
];

async function xgroupCreate(redis: Redis, stream: string, group: string): Promise<void> {
  try {
    await redis.xgroup('CREATE', stream, group, '$', 'MKSTREAM');
  } catch (err: unknown) {
    // Ignore BUSYGROUP — group already exists
    if (err instanceof Error && err.message.includes('BUSYGROUP')) return;
    throw err;
  }
}

export async function setupConsumerGroups(redis: Redis): Promise<void> {
  await xgroupCreate(redis, STREAMS.live, GROUPS.live);
  await xgroupCreate(redis, STREAMS.session, GROUPS.session);
  await xgroupCreate(redis, STREAMS.sessionEvent, GROUPS.sessionEvent);
  await xgroupCreate(redis, STREAMS.connectionEvent, GROUPS.connectionEvent);
  for (const { stream, group } of LEGACY_GROUPS) {
    // Returns 0 when the group doesn't exist; never throws for a missing group.
    await redis.xgroup('DESTROY', stream, group).catch(() => 0);
  }
  logger.info('[hub] Consumer groups created', { groups: Object.values(GROUPS) });
}

export async function reclaimPendingMessages(redis: Redis, idleMs = 30_000): Promise<number> {
  let totalReclaimed = 0;
  const streams = [
    { stream: STREAMS.live, group: GROUPS.live },
    { stream: STREAMS.session, group: GROUPS.session },
    { stream: STREAMS.sessionEvent, group: GROUPS.sessionEvent },
    { stream: STREAMS.connectionEvent, group: GROUPS.connectionEvent },
  ];
  for (const { stream, group } of streams) {
    try {
      // XAUTOCLAIM: reclaim messages idle > idleMs
      const result = await (redis as any).xautoclaim(
        stream,
        group,
        CONSUMER_NAME,
        idleMs,
        '0-0',
        'COUNT',
        '100',
      );
      // result is [nextId, entries, deletedIds] or [nextId, entries]
      const entries = Array.isArray(result[1]) ? result[1] : [];
      totalReclaimed += entries.length;
    } catch (err: unknown) {
      // Stream may not exist yet — ignore
      if (err instanceof Error && (err.message.includes('ERR') || err.message.includes('NOGROUP')))
        continue;
      throw err;
    }
  }
  logger.info('[hub] Reclaimed pending messages', { reclaimedCount: totalReclaimed });
  return totalReclaimed;
}

type EntryPayload = string;
type Callback = (payload: EntryPayload, entryId: string) => Promise<void> | void;

// Coerce a Redis stream field value (always a string on the wire) back to the JSON
// type the processors expect — numbers, booleans, arrays like "[1,3,2,4]", or the
// raw string. An empty value (iRacing "Unavailable") becomes null.
function coerceFieldValue(v: string): unknown {
  if (v === '') return null;
  if (v.startsWith('[') && v.endsWith(']')) {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

// Two on-wire encodings exist:
//   • Events streams write a single `payload` JSON field (RedisPublisher.publish_event).
//   • Telemetry streams (live/session) write field-per-column (publish_live/publish_session).
// Normalize both to the `payload` JSON string the processors JSON.parse.
export function parseEntries(raw: [string, string[]][]): Array<{ id: string; payload: string }> {
  return raw.map(([id, fields]) => {
    const idx = fields.indexOf('payload');
    if (idx !== -1) {
      return { id, payload: fields[idx + 1] ?? '' };
    }
    // Field-per-column telemetry — reconstruct the tick object.
    const obj: Record<string, unknown> = {};
    for (let i = 0; i + 1 < fields.length; i += 2) {
      obj[fields[i]] = coerceFieldValue(fields[i + 1]);
    }
    return { id, payload: JSON.stringify(obj) };
  });
}

export interface StreamHandlers {
  live: Callback;
  session: Callback;
  sessionEvent: Callback;
  connectionEvent?: Callback;
}

/** How many recent entries to scan for the latest one per client. */
const SEED_SCAN = 20;

function payloadClient(payload: string): string {
  try {
    const id = (JSON.parse(payload) as { client_id?: unknown }).client_id;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

// Replays the newest entry of each client, oldest first, so the baseline after
// a restart does not depend on whichever client happened to write last.
async function seedLatest(
  commandConn: Redis,
  stream: string,
  cb: Callback | undefined,
): Promise<void> {
  if (!cb) return;
  try {
    const seed = await (commandConn as any).xrevrange(stream, '+', '-', 'COUNT', SEED_SCAN);
    if (!Array.isArray(seed) || seed.length === 0) return;
    const seen = new Set<string>();
    const latest: Array<{ id: string; payload: string }> = [];
    for (const e of parseEntries(seed)) {
      const client = payloadClient(e.payload);
      if (seen.has(client)) continue;
      seen.add(client);
      latest.push(e);
    }
    for (const e of latest.reverse()) await cb(e.payload, e.id);
  } catch {
    // Stream doesn't exist yet — nothing to seed.
  }
}

// Redis XREADGROUP requires the same group name on every stream in a single call,
// so each stream/group pair gets its own loop; they run concurrently.
export async function streamConsumerLoop(
  consumerConn: Redis,
  commandConn: Redis,
  handlers: StreamHandlers,
  signal?: { aborted: boolean },
): Promise<void> {
  // Startup baseline: the latest connection and session events.
  await seedLatest(commandConn, STREAMS.connectionEvent, handlers.connectionEvent);
  await seedLatest(commandConn, STREAMS.sessionEvent, handlers.sessionEvent);

  // One connection per loop: a blocking XREADGROUP holds its connection, so
  // shared connections would serialize the streams and add latency.
  const pairs: Array<[string, string, Callback]> = [
    [STREAMS.live, GROUPS.live, handlers.live],
    [STREAMS.session, GROUPS.session, handlers.session],
    [STREAMS.sessionEvent, GROUPS.sessionEvent, handlers.sessionEvent],
  ];
  if (handlers.connectionEvent) {
    pairs.push([STREAMS.connectionEvent, GROUPS.connectionEvent, handlers.connectionEvent]);
  }
  const conns = pairs.map(() => consumerConn.duplicate());
  try {
    await Promise.all(
      pairs.map(([stream, group, cb], i) =>
        singleStreamLoop(conns[i], commandConn, stream, group, cb, signal),
      ),
    );
  } finally {
    conns.forEach((c) => c.disconnect());
  }
}

async function singleStreamLoop(
  consumerConn: Redis,
  commandConn: Redis,
  stream: string,
  group: string,
  callback: Callback,
  signal?: { aborted: boolean },
): Promise<void> {
  while (!signal?.aborted) {
    try {
      const result = (await (consumerConn as any).xreadgroup(
        'GROUP',
        group,
        CONSUMER_NAME,
        'BLOCK',
        100,
        'STREAMS',
        stream,
        '>',
      )) as Array<[string, [string, string[]][]]> | null;

      if (!result) continue;

      for (const [, rawEntries] of result) {
        if (!Array.isArray(rawEntries) || rawEntries.length === 0) continue;
        const entries = parseEntries(rawEntries as [string, string[]][]);
        for (const { id, payload } of entries) {
          try {
            await callback(payload, id);
            await commandConn.xack(stream, group, id);
          } catch (err) {
            logger.error('[hub] Entry processing error', { stream, id, error: String(err) });
          }
        }
      }
    } catch (err: unknown) {
      if (signal?.aborted) break;
      const errMsg = err instanceof Error ? err.message : String(err);
      // The stream or group vanished (Redis restarted without persistence, or
      // the key was deleted): recreate the group and carry on.
      if (errMsg.includes('NOGROUP')) {
        try {
          await xgroupCreate(commandConn, stream, group);
          logger.warn('[hub] Consumer group recreated', { stream, group });
          continue;
        } catch (createErr) {
          logger.error('[hub] Could not recreate consumer group', {
            stream,
            group,
            error: String(createErr),
          });
        }
      }
      logger.error('[hub] XREADGROUP error', { stream, group, error: errMsg, retryIn: 1000 });
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
