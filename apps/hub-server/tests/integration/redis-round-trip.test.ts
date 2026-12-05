/**
 * Redis integration: the real consumer + pipeline fed with entries written
 * exactly as the Rust publisher writes them (field-per-column SDK names for
 * telemetry, a `payload` JSON field for events).
 *
 * Requires REDIS_URL; skipped otherwise.
 *   REDIS_URL=redis://localhost:6379 npm run test:integration -w apps/hub-server
 */
import { describe, it, before, after, beforeEach } from 'mocha';
import { expect } from 'chai';
import Redis from 'ioredis';
import {
  setupConsumerGroups,
  reclaimPendingMessages,
  streamConsumerLoop,
} from '../../src/redis/consumer.js';
import { HubPipeline } from '../../src/pipeline/hub-pipeline.js';
import type { PersistRecord } from '../../src/persistence/records.js';
import * as store from '../../src/state/telemetry-store.js';
import * as raceState from '../../src/state/race-state.js';

const REDIS_URL = process.env.REDIS_URL;
const STREAMS = [
  'iracing:telemetry:live',
  'iracing:telemetry:session',
  'iracing:events:session',
  'iracing:events:connection',
];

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

describe('Redis integration (wire format → hub)', function () {
  this.timeout(20_000);
  let command: Redis;
  let consumer: Redis;

  before(async function () {
    if (!REDIS_URL) return this.skip();
    command = new Redis(REDIS_URL);
    consumer = new Redis(REDIS_URL);
  });

  after(() => {
    command?.disconnect();
    consumer?.disconnect();
  });

  beforeEach(async function () {
    if (!REDIS_URL) return this.skip();
    await command.del(...STREAMS);
    await setupConsumerGroups(command);
    store.resetTelemetryStore();
    raceState.resetRaceState();
  });

  it('consumes all four streams, writes race-state KV, publishes a pit-entry event and records laps', async () => {
    const persisted: PersistRecord[] = [];
    const pipeline = new HubPipeline({ commandConn: command, persist: (r) => persisted.push(r) });
    const abort = { aborted: false };
    const loop = streamConsumerLoop(
      consumer,
      command,
      {
        live: (p) => pipeline.onLive(p),
        session: (p) => pipeline.onSession(p),
        sessionEvent: (p) => pipeline.onSessionEvent(p),
        connectionEvent: (p) => pipeline.onConnectionEvent(p),
      },
      abort,
    );

    const sub = new Redis(REDIS_URL!);
    const events: Array<{ type: string }> = [];
    await sub.subscribe('hub:events');
    sub.on('message', (_c, m) => events.push(JSON.parse(m)));

    await command.xadd(
      'iracing:events:connection',
      '*',
      'payload',
      JSON.stringify({ status: 'Connected', ts: Date.now() }),
    );
    await command.xadd(
      'iracing:events:session',
      '*',
      'payload',
      JSON.stringify({
        active: true,
        ts: Date.now(),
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
      }),
    );
    await waitFor(() => store.getTelemetryState().sessionKey === '9001:0');

    // Three short laps (20 s each at 10 Hz live / 5 Hz session), pit road at the end.
    let ts = Date.now();
    let t = 100;
    let fuel = 30;
    let lc = 0;
    for (let lap = 0; lap < 4; lap++) {
      for (let i = 0; i < 200; i++) {
        const onPit = lap === 3 && i > 150;
        await command.xadd(
          'iracing:telemetry:live',
          '*',
          ...fields({
            _ts: ts,
            SessionTime: t,
            SessionNum: 0,
            SessionFlags: 4,
            LapCompleted: lc,
            Lap: lc + 1,
            OnPitRoad: onPit,
            Speed: 50,
          }),
        );
        if (i % 2 === 0) {
          await command.xadd(
            'iracing:telemetry:session',
            '*',
            ...fields({
              _ts: ts,
              FuelLevel: fuel.toFixed(4),
              SessionLapsRemain: 20 - lc,
              CarIdxLapCompleted: [lc],
              CarIdxPosition: [1],
              CarIdxOnPitRoad: [onPit],
            }),
          );
        }
        ts += 100;
        t += 0.1;
        fuel -= 1 / 200;
      }
      lc++;
    }

    await waitFor(async () => (await command.get('hub:race-state:latest')) !== null);
    await waitFor(() => events.some((e) => e.type === 'hero:pit_entry'));
    await waitFor(() => persisted.filter((r) => r.kind === 'lap').length >= 3);

    const laps = persisted.flatMap((r) => (r.kind === 'lap' ? [r.record] : []));
    const valid = laps.filter((l) => l.validForFuel);
    expect(valid.length).to.be.greaterThanOrEqual(2);
    for (const l of valid) expect(l.fuelUsed!).to.be.closeTo(1, 0.05);
    expect(events.some((e) => e.type === 'hero:lap_complete')).to.equal(true);
    const kv = JSON.parse((await command.get('hub:race-state:latest'))!);
    expect(kv.session.sessionId).to.equal('9001:0');

    abort.aborted = true;
    await loop;
    sub.disconnect();
  });

  it('reclaims entries that were delivered but never acknowledged (restart)', async () => {
    await command.xadd('iracing:telemetry:session', '*', ...fields({ _ts: 1, FuelLevel: 10 }));
    await command.xadd('iracing:telemetry:session', '*', ...fields({ _ts: 2, FuelLevel: 9 }));
    // Deliver without ACK, as a crashed hub would.
    await command.xreadgroup(
      'GROUP',
      'hub:session-processor',
      'crashed-consumer',
      'STREAMS',
      'iracing:telemetry:session',
      '>',
    );
    const reclaimed = await reclaimPendingMessages(command, 0);
    expect(reclaimed).to.equal(2);
  });
});
