/**
 * Integration test, not a developer test: it runs the real StreamConsumer, TelemetryIngest and TelemetryStore against
 * a real Redis, fed with entries written exactly as the Rust publisher writes them (field per column with SDK names
 * for telemetry, one `payload` JSON field for events; Docs/Specs/contracts/redis-streams.md).
 *
 * It deletes the `iracing:*` streams, so it needs a database of its own: REDIS_TEST_URL must name a database other
 * than 0, which the hub and the Tauri client use. It is skipped when REDIS_TEST_URL is unset, so `npm test` stays
 * hermetic, and fails when it names database 0. (REDIS_URL is deliberately not read: it points at the live database.)
 *   REDIS_TEST_URL=redis://localhost:6379/15 npx mocha test/integration/redis-round-trip.test.ts
 */
import { randomUUID } from 'node:crypto';
import { expect } from 'chai';
import { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import { RedisService } from '../../src/entities/redis-service.js';
import {
  STREAMS,
  StreamConsumer,
  type StreamHandlers,
} from '../../src/entities/stream-consumer.js';
import { createStubInstance } from 'sinon';
import { CheckpointStore } from '../../src/entities/checkpoint-store.js';
import { RaceEventPublisher } from '../../src/entities/race-event-publisher.js';
import { SessionContext } from '../../src/entities/session-context.js';
import { SessionRegistry } from '../../src/entities/session-registry.js';
import { SessionRouter } from '../../src/entities/session-router.js';
import { TelemetryStore } from '../../src/entities/telemetry-store.js';

const REDIS_URL = process.env.REDIS_TEST_URL;

function databaseIndex(url: string): number {
  const path = new URL(url).pathname.slice(1);
  return path === '' ? 0 : Number(path);
}
const STREAM_KEYS = Object.values(STREAMS);
const GROUP_SUFFIXES = [
  'live-processor',
  'session-processor',
  'session-event-processor',
  'connection-event-processor',
];

const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
} as unknown as NamespacedLogger;

/** Field-per-column encoding, as `telemetry_value_to_string` in the Rust publisher: arrays as JSON, the rest as text. */
function fields(o: Record<string, unknown>): string[] {
  return Object.entries(o).flatMap(([k, v]) => [
    k,
    Array.isArray(v) ? JSON.stringify(v) : String(v),
  ]);
}

async function waitFor(cond: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > ms) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function sessionEvent(clientId: string) {
  return {
    active: true,
    ts: Date.now(),
    client_id: clientId,
    track_name: 'Okayama',
    player_car_name: 'MX-5',
    player_car_idx: 0,
    session_type: 'Race',
    wall_clock_time: '',
    sub_session_id: 9001,
    session_id: 1,
    fuel_max_ltr: 40,
    drivers: [
      {
        car_idx: 0,
        user_name: 'Jane',
        car_number: '7',
        team_name: '',
        car_class_id: 1,
        car_class_short_name: 'MX5',
        car_screen_name: 'MX-5',
        is_spectator: false,
        is_pace_car: false,
      },
    ],
    camera_groups: [{ group_num: 9, group_name: 'TV1' }],
  };
}

describe('Redis integration (wire format → server store)', function () {
  this.timeout(20_000);

  let writer: Redis;
  let redis: RedisService;
  let registry: SessionRegistry;
  let router: SessionRouter;
  /** The session the router opened for the client's events. */
  const context = (): SessionContext => registry.list()[0];
  /** That session's store; an empty one until the router opens it. */
  const store = (): TelemetryStore => registry.list()[0]?.telemetry ?? new TelemetryStore();
  let consumer: StreamConsumer | null;
  let keyPrefix: string;
  let consumerName: string;
  let clientId: string;

  function createConsumer(reclaimIdleMs?: number) {
    const handlers: StreamHandlers = {
      live: (payload) => router.live(payload),
      session: (payload) => router.session(payload),
      sessionEvent: (payload) => router.sessionEvent(payload),
      connectionEvent: (payload) => router.connectionEvent(payload),
    };
    return new StreamConsumer(
      redis,
      handlers,
      {
        keyPrefix,
        consumerName,
        blockMs: 50,
        errorBackoffMs: 100,
        ...(reclaimIdleMs === undefined ? {} : { reclaimIdleMs }),
      },
      silentLogger,
    );
  }

  before(function () {
    if (!REDIS_URL) return this.skip();
    const db = databaseIndex(REDIS_URL);
    if (!Number.isInteger(db) || db < 1) {
      throw new Error(
        `REDIS_TEST_URL must name a database other than 0 (got ${db}): this test deletes the iracing:* streams`,
      );
    }
    writer = new Redis(REDIS_URL);
  });

  after(() => {
    writer?.disconnect();
  });

  beforeEach(async function () {
    if (!REDIS_URL) return this.skip();

    keyPrefix = `itest-${randomUUID()}`;
    consumerName = `itest-consumer-${randomUUID()}`;
    clientId = randomUUID();
    // The startup seed replays the newest event of every client in the stream, so entries left by earlier runs would
    // make another client the accepted one. Start from empty streams, as the hub's version of this test does.
    await writer.del(...STREAM_KEYS);

    redis = new RedisService({ url: REDIS_URL, maxRetryDelayMs: 1000 }, silentLogger);
    // The session's analysis runs with stubbed outputs: this test is about the wire and the store.
    const events = createStubInstance(RaceEventPublisher);
    events.publish.resolves();
    events.writeRaceState.resolves();
    const checkpoints = createStubInstance(CheckpointStore);
    checkpoints.saveIdentity.resolves();
    checkpoints.saveCars.resolves();
    registry = new SessionRegistry({
      create: (base) => new SessionContext({ base, events, checkpoints, logger: silentLogger }),
      logger: silentLogger,
    });
    router = new SessionRouter({ registry, logger: silentLogger });
    consumer = null;
  });

  afterEach(async function () {
    if (!REDIS_URL) return;

    await consumer?.stop();
    await redis.close();
    for (const [i, stream] of STREAM_KEYS.entries()) {
      await writer.xgroup('DESTROY', stream, `${keyPrefix}:${GROUP_SUFFIXES[i]}`).catch(() => 0);
    }
  });

  it('consumes all four streams into the store and acks every entry', async () => {
    consumer = createConsumer();
    await consumer.start();

    await writer.xadd(
      STREAMS.connectionEvent,
      '*',
      'payload',
      JSON.stringify({ status: 'Connected', ts: Date.now(), client_id: clientId }),
    );
    await writer.xadd(STREAMS.sessionEvent, '*', 'payload', JSON.stringify(sessionEvent(clientId)));
    // Each stream has its own read loop: a frame read before its client's session event has no session to go to yet.
    await waitFor(() => store().sessionInfo !== null);
    await writer.xadd(
      STREAMS.live,
      '*',
      ...fields({
        _ts: Date.now(),
        _client: clientId,
        SessionTime: 100.5,
        SessionNum: 0,
        SessionFlags: 4,
        Lap: 3,
        LapCompleted: 2,
        OnPitRoad: false,
        Speed: 50.25,
        CarIdxLapDistPct: [0.12, 0.45],
      }),
    );
    await writer.xadd(
      STREAMS.session,
      '*',
      ...fields({
        _ts: Date.now(),
        _client: clientId,
        FuelLevel: '12.3456',
        SessionLapsRemain: 18,
        CarIdxPosition: [1, 2],
        CarIdxOnPitRoad: [false, true],
      }),
    );

    await waitFor(
      () => store().live !== null && store().session !== null && store().sessionInfo !== null,
    );

    expect(context().fieldClient()).to.equal(clientId);
    expect(store().iracingConnected).to.equal(true);
    expect(store().sessionInfo?.track_name).to.equal('Okayama');
    expect(store().sessionInfo?.sub_session_id).to.equal(9001);
    expect(store().live).to.include({
      clientId,
      lap: 3,
      lapCompleted: 2,
      speed: 50.25,
      onPitRoad: false,
      sessionNum: 0,
    });
    expect(store().live?.carIdxLapDistPct).to.deep.equal([0.12, 0.45]);
    expect(store().session).to.include({ clientId, fuelLevel: 12.3456, sessionLapsRemain: 18 });
    expect(store().session?.carIdxOnPitRoad).to.deep.equal([false, true]);
    expect(registry.clients.get(clientId)?.iracingConnected).to.equal(true);

    for (const [i, stream] of STREAM_KEYS.entries()) {
      await waitFor(async () => {
        const [count] = (await writer.xpending(stream, `${keyPrefix}:${GROUP_SUFFIXES[i]}`)) as [
          number,
        ];
        return count === 0;
      });
    }
  });

  it('seeds the latest connection and session events at startup', async () => {
    await writer.xadd(
      STREAMS.connectionEvent,
      '*',
      'payload',
      JSON.stringify({ status: 'Connected', ts: Date.now(), client_id: clientId }),
    );
    await writer.xadd(STREAMS.sessionEvent, '*', 'payload', JSON.stringify(sessionEvent(clientId)));

    consumer = createConsumer();
    await consumer.start();

    expect(context().fieldClient()).to.equal(clientId);
    expect(store().iracingConnected).to.equal(true);
    expect(store().sessionInfo?.track_name).to.equal('Okayama');
  });

  it('processes and acks entries a crashed consumer left pending (restart)', async () => {
    const sessionGroup = `${keyPrefix}:session-processor`;
    await writer.xgroup('CREATE', STREAMS.session, sessionGroup, '$', 'MKSTREAM');
    await writer.xadd(
      STREAMS.session,
      '*',
      ...fields({ _ts: Date.now(), _client: clientId, FuelLevel: 10 }),
    );
    await writer.xadd(
      STREAMS.session,
      '*',
      ...fields({ _ts: Date.now(), _client: clientId, FuelLevel: 9 }),
    );
    // Deliver without ACK, as a crashed server would.
    await writer.xreadgroup(
      'GROUP',
      sessionGroup,
      'crashed-consumer',
      'STREAMS',
      STREAMS.session,
      '>',
    );

    consumer = createConsumer(0);
    await consumer.start();

    // The backlog is read before the startup seed, so there is no session yet: the router records the client's frames.
    expect(registry.clients.get(clientId)?.session?.fuelLevel).to.equal(9);
    const [count] = (await writer.xpending(STREAMS.session, sessionGroup)) as [number];
    expect(count).to.equal(0);
  });
});
