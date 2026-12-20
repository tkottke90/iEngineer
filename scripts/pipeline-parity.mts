#!/usr/bin/env -S npx tsx
/**
 * Parity check between the hub's analysis pipeline (apps/hub-server, HubPipeline) and its port in apps/server
 * (AnalysisPipeline). See Docs/plans/server-analysis-pipeline.md, Phase 6.
 *
 * For each scenario it runs the session simulator against a dedicated Redis database, records every stream entry as
 * it is written (the simulator's MAXLEN would trim most of a session), then replays the identical entries into both
 * pipelines in one process, with the clock pinned to each entry's timestamp. It then diffs everything they produce:
 * persisted records, change notifications, every Redis write (events, the events ring, the race-state snapshot,
 * checkpoints), and the final strategy snapshot, race state, session key and car checkpoint.
 *
 * The server deliberately differs from the hub in three places: unknown values (Docs/Specs/unknown-is-null.md), where it
 * reports null for the hub's 0 or stale live value (car samples included), the gap model (Docs/Specs/gap-model-battles.md), which emits
 * different gap:* events and battles, and the race event envelope's `carIdx` (Docs/Specs/per-car-analysis.md §2), which
 * the hub does not have. `blankKnownDivergences` blanks or drops exactly those on both sides before the comparison;
 * everything else, including which other events are published and in what order, must still match.
 *
 * Neither pipeline touches Redis or PostgreSQL during the replay: both get recording fakes. Only the simulator's
 * capture uses Redis, and only a database other than 0 (the one the hub and the Tauri client use), whose
 * `iracing:*` streams it deletes.
 *
 * Usage (from the repo root):
 *   npx tsx scripts/pipeline-parity.mts --redis redis://localhost:6379/15            # built-in scenarios
 *   npx tsx scripts/pipeline-parity.mts --redis redis://localhost:6379/15 -- --laps 4 --pit-lap 2   # one custom run
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Redis } from 'ioredis';
import sinon from 'sinon';

const ROOT = resolve(import.meta.dirname, '..');
const STREAMS = [
  'iracing:events:connection',
  'iracing:events:session',
  'iracing:telemetry:session',
  'iracing:telemetry:live',
] as const;
type StreamKey = (typeof STREAMS)[number];

const SCENARIOS: Record<string, string[]> = {
  'pit-stop': [
    '--laps',
    '6',
    '--lap-time',
    '30',
    '--pit-lap',
    '3',
    '--end',
    '--sub-session',
    '4242',
  ],
  'multi-driver': [
    '--laps',
    '8',
    '--lap-time',
    '30',
    '--pit-lap',
    '3',
    '--driver-swap-lap',
    '3',
    '--yaml-lag-s',
    '20',
    '--incident-lap',
    '5',
    '--player-out-lap',
    '6',
    '--rival-pits',
    '--end',
    '--sub-session',
    '4343',
  ],
  // A timed race, so both pipelines persist the Race session's planned end.
  'timed-race': [
    '--laps',
    '4',
    '--lap-time',
    '30',
    '--race-time',
    '600',
    '--end',
    '--sub-session',
    '4444',
  ],
};

// ---------------------------------------------------------------------------------------------------------------
// Arguments and the Redis guard

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const ownArgs = sep === -1 ? argv : argv.slice(0, sep);
const simArgs = sep === -1 ? null : argv.slice(sep + 1);
const redisUrl = ownArgs[ownArgs.indexOf('--redis') + 1];

if (!ownArgs.includes('--redis') || !redisUrl)
  fail('Pass --redis <url> naming a database other than 0.');
const dbPath = new URL(redisUrl).pathname.slice(1);
const db = dbPath === '' ? 0 : Number(dbPath);
if (!Number.isInteger(db) || db < 1) {
  fail(
    `--redis must name a database other than 0 (got ${db}): the capture deletes the iracing:* streams there.`,
  );
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

// ---------------------------------------------------------------------------------------------------------------
// Capture

interface Entry {
  stream: StreamKey;
  id: string;
  ms: number;
  seq: number;
  payload: string;
}

async function capture(
  simulatorArgs: string[],
  parseEntries: (raw: [string, string[] | null][]) => { id: string; payload: string }[],
): Promise<Entry[]> {
  const redis = new Redis(redisUrl);
  await redis.del(...STREAMS);

  const entries: Entry[] = [];
  const last: Record<StreamKey, string> = Object.fromEntries(
    STREAMS.map((s) => [s, '0']),
  ) as Record<StreamKey, string>;
  let simDone = false;

  const sim = spawn(
    process.execPath,
    [join(ROOT, 'scripts/simulate-session.mjs'), '--speed', '10', ...simulatorArgs],
    {
      env: { ...process.env, REDIS_URL: redisUrl },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const exited = new Promise<number>((res) => sim.on('exit', (code) => res(code ?? 1)));
  void exited.then(() => (simDone = true));

  // Keep reading until the simulator has exited and a read comes back empty.
  for (;;) {
    const reply = (await redis.xread(
      'COUNT',
      5000,
      'BLOCK',
      200,
      'STREAMS',
      ...STREAMS,
      ...STREAMS.map((s) => last[s]),
    )) as Array<[StreamKey, [string, string[]][]]> | null;
    if (!reply) {
      if (simDone) break;
      continue;
    }
    for (const [stream, raw] of reply) {
      last[stream] = raw[raw.length - 1][0];
      for (const { id, payload } of parseEntries(raw)) {
        const [ms, seq] = id.split('-').map(Number);
        entries.push({ stream, id, ms, seq, payload });
      }
    }
  }

  const code = await exited;
  await redis.del(...STREAMS);
  await redis.quit();
  if (code !== 0) throw new Error(`simulator exited with ${code}`);

  // A fixed order for entries in the same millisecond: the live consumer reads the streams concurrently, so any
  // order is one the real system could see.
  const rank = (s: StreamKey) => STREAMS.indexOf(s);
  return entries.sort((a, b) => a.ms - b.ms || rank(a.stream) - rank(b.stream) || a.seq - b.seq);
}

// ---------------------------------------------------------------------------------------------------------------
// Recording fakes

type Call = [method: string, ...args: unknown[]];

/** What a run left in Redis: strings, lists, hashes and TTLs. */
interface RedisState {
  kv: Map<string, string>;
  lists: Map<string, string[]>;
  hashes: Map<string, Record<string, string>>;
  ttl: Map<string, number>;
}

/** Just enough ioredis for the publisher and the checkpoint store: it records every call and keeps the state. */
function recordingRedis(calls: Call[], state: RedisState) {
  const { kv, lists, hashes, ttl } = state;
  const rec = (method: string, ...args: unknown[]) => calls.push([method, ...args]);
  return {
    publish: async (...a: unknown[]) => (rec('publish', ...a), 1),
    lpush: async (k: string, v: string) => (
      rec('lpush', k, v),
      lists.set(k, [v, ...(lists.get(k) ?? [])]),
      1
    ),
    ltrim: async (k: string, start: number, stop: number) => (
      rec('ltrim', k, start, stop),
      lists.set(k, (lists.get(k) ?? []).slice(start, stop + 1)),
      'OK'
    ),
    expire: async (k: string, s: number) => (rec('expire', k, s), ttl.set(k, s), 1),
    setex: async (k: string, s: number, v: string) => (
      rec('setex', k, s, v),
      kv.set(k, v),
      ttl.set(k, s),
      'OK'
    ),
    set: async (k: string, v: string) => (rec('set', k, v), kv.set(k, v), 'OK'),
    get: async (k: string) => kv.get(k) ?? null,
    del: async (k: string) => (rec('del', k), kv.delete(k), 1),
    hset: async (k: string, f: Record<string, string>) => (
      rec('hset', k, f),
      hashes.set(k, { ...hashes.get(k), ...f }),
      1
    ),
    hgetall: async (k: string) => hashes.get(k) ?? {},
    lrange: async () => [],
  };
}

const emptyRedisState = (): RedisState => ({
  kv: new Map(),
  lists: new Map(),
  hashes: new Map(),
  ttl: new Map(),
});

const silentLogger: any = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  createChildLogger: () => silentLogger,
};

// ---------------------------------------------------------------------------------------------------------------
// Replay

interface Output {
  persisted: unknown[];
  reasons: string[];
  redis: Call[];
  redisState: RedisState;
  strategy: unknown;
  race: unknown;
  sessionKey: string | null;
  cars: unknown;
}

async function main() {
  // The hub's logger opens file transports under ./logs at import: keep them out of the repo, and quiet.
  process.env.LOG_LEVEL = 'error';
  process.chdir(mkdtempSync(join(tmpdir(), 'pipeline-parity-')));

  const hub = {
    pipeline: await import(join(ROOT, 'apps/hub-server/src/pipeline/hub-pipeline.ts')),
    store: await import(join(ROOT, 'apps/hub-server/src/state/telemetry-store.ts')),
    race: await import(join(ROOT, 'apps/hub-server/src/state/race-state.ts')),
  };
  const S = join(ROOT, 'apps/server/src');
  const server = {
    context: await import(join(S, 'entities/session-context.ts')),
    registry: await import(join(S, 'entities/session-registry.ts')),
    router: await import(join(S, 'entities/session-router.ts')),
    events: await import(join(S, 'entities/race-event-publisher.ts')),
    checkpoints: await import(join(S, 'entities/checkpoint-store.ts')),
    entries: await import(join(S, 'utils/stream-entries.utils.ts')),
  };

  const scenarios = simArgs ? { custom: simArgs } : SCENARIOS;
  let failed = 0;

  for (const [name, args] of Object.entries(scenarios)) {
    process.stdout.write(`\n== ${name}: simulating ${args.join(' ')}\n`);
    const entries = await capture(args, server.entries.parseEntries);
    const counts = STREAMS.map(
      (s) => `${s.split(':').pop()}=${entries.filter((e) => e.stream === s).length}`,
    );
    process.stdout.write(`   captured ${entries.length} entries (${counts.join(', ')})\n`);

    const clock = sinon.useFakeTimers({ now: entries[0]?.ms ?? 0, toFake: ['Date'] });
    try {
      // --- hub
      hub.store.resetTelemetryStore();
      hub.race.resetRaceState();
      const hubOut: Output = {
        persisted: [],
        reasons: [],
        redis: [],
        redisState: emptyRedisState(),
        strategy: null,
        race: null,
        sessionKey: null,
        cars: null,
      };
      const hubPipeline = new hub.pipeline.HubPipeline({
        commandConn: recordingRedis(hubOut.redis, hubOut.redisState),
        persist: (r: unknown) => hubOut.persisted.push(r),
        notify: (reason: string) => hubOut.reasons.push(reason),
        safetyMarginLaps: 0.5,
        carSampleIntervalS: 5,
      });
      const hubHandlers: Record<StreamKey, (p: string) => Promise<void>> = {
        'iracing:telemetry:live': (p) => hubPipeline.onLive(p),
        'iracing:telemetry:session': (p) => hubPipeline.onSession(p),
        'iracing:events:session': (p) => hubPipeline.onSessionEvent(p),
        'iracing:events:connection': (p) => hubPipeline.onConnectionEvent(p),
      };

      // --- server
      const srvOut: Output = {
        persisted: [],
        reasons: [],
        redis: [],
        redisState: emptyRedisState(),
        strategy: null,
        race: null,
        sessionKey: null,
        cars: null,
      };
      const srvRedis = recordingRedis(srvOut.redis, srvOut.redisState);
      // The server's sessions, fed through its router as the stream consumer does. The scenario runs one session.
      const registry = new server.registry.SessionRegistry({
        create: (base: string) =>
          new server.context.SessionContext({
            base,
            events: new server.events.RaceEventPublisher(srvRedis, silentLogger, 'hub'),
            checkpoints: new server.checkpoints.CheckpointStore(srvRedis, 'hub'),
            logger: silentLogger,
            persist: (r: unknown) => srvOut.persisted.push(r),
            safetyMarginLaps: 0.5,
            carSampleIntervalS: 5,
          }),
        logger: silentLogger,
      });
      // The session's context, kept after it closes so its final state can be read.
      let context: InstanceType<typeof server.context.SessionContext> | null = null;
      registry.onOpened(
        (opened: InstanceType<typeof server.context.SessionContext>) => (context = opened),
      );
      registry.onChange((reason: string) => srvOut.reasons.push(reason));
      const router = new server.router.SessionRouter({ registry, logger: silentLogger });
      const srvHandlers: Record<StreamKey, (p: string) => Promise<void>> = {
        'iracing:telemetry:live': router.live,
        'iracing:telemetry:session': router.session,
        'iracing:events:session': router.sessionEvent,
        'iracing:events:connection': router.connectionEvent,
      };

      // Interleave the two so both see exactly the same clock for every entry.
      for (const entry of entries) {
        clock.setSystemTime(entry.ms);
        await hubHandlers[entry.stream](entry.payload);
        await srvHandlers[entry.stream](entry.payload);
      }
      // Let fire-and-forget writes settle before reading the recorders.
      await new Promise((r) => setImmediate(r));

      const end = (entries.at(-1)?.ms ?? 0) + 1;
      hubOut.strategy = hubPipeline.strategy.snapshot(end);
      hubOut.race = structuredClone(hub.race.getSnapshot());
      hubOut.sessionKey = hub.store.getTelemetryState().sessionKey;
      hubOut.cars = [...hubPipeline.cars.checkpoint()];
      if (!context) throw new Error('the server opened no session');
      srvOut.strategy = context.playerAnalysis()?.strategy.snapshot(end) ?? null;
      srvOut.race = structuredClone(context.race.getSnapshot());
      srvOut.sessionKey = context.telemetry.sessionKey;
      srvOut.cars = [...context.pipeline.cars.checkpoint()];

      failed += report(hubOut, srvOut) ? 0 : 1;
    } finally {
      clock.restore();
    }
  }

  process.stdout.write(failed ? `\n${failed} scenario(s) differ\n` : '\nAll scenarios match\n');
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------------------------
// Known divergences (Docs/Specs/unknown-is-null.md, Docs/Specs/gap-model-battles.md)

const BLANKED = '<blanked: known divergence>';
const HERO_FIELDS = [
  'fuelLevel',
  'fuelUsePerHour',
  'brake',
  'throttle',
  'latAccel',
  'longAccel',
  'speed',
  'gear',
  'waterTemp',
  'oilTemp',
  'incidentCount',
  'lapDeltaToBest',
  'lapCurrentTime',
  'tireCompound',
];
const EVENT_FIELDS = ['sessionTime', 'lapNumber', 'lapDistPct'];
const CAR_FIELDS = ['pitEntryTime', 'pitExitTime', 'estimatedPitDuration', 'tireCompound'];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const blankFields = (o: Record<string, unknown>, fields: string[]) => {
  for (const f of fields) if (f in o) o[f] = BLANKED;
};

/** A gap:* race event as a JSON string (a Redis value), or a recorded call (publish, lpush) carrying one last. */
function isGapEvent(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0 && isGapEvent(value[value.length - 1]);
  if (typeof value !== 'string' || !value.includes('"gap:')) return false;
  try {
    const parsed: unknown = JSON.parse(value);
    return (
      isObject(parsed) &&
      typeof parsed.type === 'string' &&
      parsed.type.startsWith('gap:') &&
      'payload' in parsed
    );
  } catch {
    return false;
  }
}

/**
 * A copy of `value` with the fields the two pipelines differ on by design blanked, descending into arrays, objects and
 * JSON strings (Redis values). Race events: the envelope's `sessionTime` / `lapNumber` / `lapDistPct` and a pit exit's
 * `estimatedPitDuration`. Race-state snapshots: the hero's own values, every car's pit times and tire compound (a
 * name or null on the server, the index as a string or 'Unknown' on the hub), and `activeBattles`.
 * Persisted car samples: `lapDistPct` and `trackSurface`, which the hub copies from a stale live frame. The fuel
 * model's fields appear in none of the compared outputs (the strategy snapshot carries its own fuel figures, and the
 * pit-window payload's deficit is always a number), so nothing of it is blanked.
 *
 * Every gap:* event is dropped from arrays: the published messages, the ring writes and the ring lists. The ring is
 * trimmed to 100 entries, so the filtered rings stay comparable only while a scenario publishes fewer than 100 events
 * (the built-in ones publish about 20).
 */
function blankKnownDivergences(value: unknown): unknown {
  if (typeof value === 'string') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return value;
    }
    return typeof parsed === 'object' && parsed !== null
      ? JSON.stringify(blankKnownDivergences(parsed))
      : value;
  }
  if (Array.isArray(value)) return value.filter((v) => !isGapEvent(v)).map(blankKnownDivergences);
  if (!isObject(value)) return value;

  const out = Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, blankKnownDivergences(v)]),
  );
  if (typeof out.type === 'string' && 'sessionId' in out && isObject(out.payload)) {
    delete out.carIdx;
    blankFields(out, EVENT_FIELDS);
    blankFields(out.payload, ['estimatedPitDuration']);
  }
  if (out.kind === 'car_sample' && isObject(out.sample))
    blankFields(out.sample, ['lapDistPct', 'trackSurface']);
  if ('field' in out && 'hero' in out && 'signals' in out) {
    if (isObject(out.hero)) blankFields(out.hero, HERO_FIELDS);
    if (isObject(out.signals)) blankFields(out.signals, ['activeBattles']);
    if (isObject(out.field))
      for (const car of Object.values(out.field)) if (isObject(car)) blankFields(car, CAR_FIELDS);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Diff

function report(hubRaw: Output, srvRaw: Output): boolean {
  // Notifications, strategy, session key and car checkpoints are compared as they are.
  const normalize = (o: Output): Output => ({
    ...o,
    persisted: blankKnownDivergences(o.persisted) as unknown[],
    redis: blankKnownDivergences(o.redis) as Call[],
    race: blankKnownDivergences(o.race),
  });
  const hub = normalize(hubRaw);
  const srv = normalize(srvRaw);
  let ok = true;
  const summary = (label: string, a: unknown, b: unknown, detail?: string) => {
    const same = isDeepStrictEqual(a, b);
    ok &&= same;
    process.stdout.write(`   ${same ? 'same' : 'DIFF'}  ${label}${detail ? `  ${detail}` : ''}\n`);
    return same;
  };

  // Fire-and-forget writes interleave by promise timing, which carries no meaning on its own. What matters: the
  // messages subscribers see, in order; the content writes to each key, in order (LTRIM/EXPIRE bookkeeping aside);
  // and the state Redis is left in.
  const published = (calls: Call[]) => calls.filter((c) => c[0] === 'publish');
  const contentWrites = (calls: Call[]) => {
    const map = new Map<string, Call[]>();
    for (const call of calls) {
      if (call[0] === 'publish' || call[0] === 'ltrim' || call[0] === 'expire') continue;
      map.set(String(call[1]), [...(map.get(String(call[1])) ?? []), call]);
    }
    return Object.fromEntries([...map].sort(([a], [b]) => a.localeCompare(b)));
  };
  const stateOf = (r: RedisState) =>
    blankKnownDivergences({
      kv: Object.fromEntries([...r.kv].sort()),
      lists: Object.fromEntries([...r.lists].sort()),
      hashes: Object.fromEntries([...r.hashes].sort()),
      ttl: Object.fromEntries([...r.ttl].sort()),
    });
  diffList('redis published messages', published(hub.redis), published(srv.redis));
  const hubWrites = contentWrites(hub.redis);
  const srvWrites = contentWrites(srv.redis);
  if (
    !summary(
      'redis writes per key',
      hubWrites,
      srvWrites,
      `keys=${Object.keys(hubWrites).join(', ')}`,
    )
  ) {
    for (const k of new Set([...Object.keys(hubWrites), ...Object.keys(srvWrites)])) {
      if (!isDeepStrictEqual(hubWrites[k], srvWrites[k]))
        diffList(`  ${k}`, hubWrites[k] ?? [], srvWrites[k] ?? [], false);
    }
  }
  if (!summary('redis final state', stateOf(hub.redisState), stateOf(srv.redisState))) {
    process.stdout.write(
      `         hub:    ${clip(stateOf(hub.redisState))}\n         server: ${clip(stateOf(srv.redisState))}\n`,
    );
  }

  diffList('persisted records', hub.persisted, srv.persisted, true, (r: any) => r.kind);
  diffList('change notifications', hub.reasons, srv.reasons, true, (r) => String(r));
  function diffList(
    label: string,
    a: unknown[],
    b: unknown[],
    counted = true,
    kind: (item: any) => string = (c: any) => String(c[0]),
  ) {
    const detail = counted
      ? `(${a.length} vs ${b.length}) ${countBy(a, kind)}`
      : `(${a.length} vs ${b.length})`;
    if (summary(label, a, b, detail)) return;
    const i = a.findIndex((x, n) => !isDeepStrictEqual(x, b[n]));
    const at = i === -1 ? Math.min(a.length, b.length) : i;
    process.stdout.write(
      `         first difference at #${at}\n         hub:    ${clip(a[at])}\n         server: ${clip(b[at])}\n`,
    );
  }

  for (const key of ['strategy', 'race', 'sessionKey', 'cars'] as const) {
    if (!summary(key, hub[key], srv[key])) {
      process.stdout.write(
        `         hub:    ${clip(hub[key])}\n         server: ${clip(srv[key])}\n`,
      );
    }
  }
  return ok;
}

function countBy(items: unknown[], key: (item: any) => string): string {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${k}=${n}`).join(' ');
}

function clip(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

await main();
