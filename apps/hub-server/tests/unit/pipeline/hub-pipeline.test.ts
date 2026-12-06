import { describe, it, beforeEach } from 'mocha';
import { expect } from 'chai';
import { HubPipeline } from '../../../src/pipeline/hub-pipeline.js';
import type { PersistRecord } from '../../../src/persistence/records.js';
import * as store from '../../../src/state/telemetry-store.js';
import * as raceState from '../../../src/state/race-state.js';
import { fakeRedis } from '../cars/fake-redis.js';
import { buildSample } from '../../../src/persistence/sampler.js';

function mockRedis() {
  return {
    ...fakeRedis(),
    setex: async () => {},
    publish: async () => 0,
    lpush: async () => 1,
    ltrim: async () => {},
    expire: async () => {},
  } as any;
}

/** Field-per-column payload as `parseEntries` reconstructs it (SDK names). */
const wire = (o: Record<string, unknown>) => JSON.stringify(o);

const sessionEvent = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    active: true,
    ts: 1000,
    track_name: 'Okayama',
    player_car_name: 'MX-5',
    player_car_idx: 0,
    session_type: 'Race',
    wall_clock_time: '',
    sub_session_id: 4242,
    session_id: 1,
    fuel_max_ltr: 40,
    max_fuel_pct: 1,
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
    ...o,
  });

describe('HubPipeline (wire format → session → analysis → persistence)', () => {
  let persisted: PersistRecord[];
  let notified: string[];
  let pipeline: HubPipeline;
  let redis: ReturnType<typeof mockRedis>;

  beforeEach(() => {
    store.resetTelemetryStore();
    raceState.resetRaceState();
    persisted = [];
    notified = [];
    redis = mockRedis();
    pipeline = new HubPipeline({
      commandConn: redis,
      persist: (r) => persisted.push(r),
      notify: (r) => notified.push(r),
    });
  });

  async function drive(laps: number, lapTime = 90, burn = 2) {
    let ts = 10_000;
    let t = 100;
    let fuel = 30;
    let lc = 0;
    for (let lap = 0; lap <= laps; lap++) {
      for (let i = 0; i < lapTime * 4; i++) {
        await pipeline.onLive(
          wire({
            _ts: ts,
            SessionTime: t,
            SessionNum: 0,
            PlayerCarIdx: 0,
            SessionFlags: 4,
            LapCompleted: lc,
            Lap: lc + 1,
            OnPitRoad: false,
            Speed: 50,
          }),
        );
        if (i % 2 === 0) {
          await pipeline.onSession(
            wire({
              _ts: ts,
              FuelLevel: fuel,
              SessionLapsRemain: 20 - lc,
              CarIdxLapCompleted: [lc],
              CarIdxPosition: [1],
              CarIdxOnPitRoad: [false],
            }),
          );
        }
        ts += 250;
        t += 0.25;
        fuel -= burn / (lapTime * 4);
      }
      lc++;
    }
    await pipeline.onLive(
      wire({
        _ts: ts,
        SessionTime: t,
        SessionNum: 0,
        PlayerCarIdx: 0,
        LapCompleted: lc,
        OnPitRoad: false,
      }),
    );
  }

  it('opens a session keyed by sub-session, seeds the field and persists the session row', async () => {
    await pipeline.onSessionEvent(sessionEvent());
    expect(store.getTelemetryState().sessionKey).to.equal('4242:0');
    expect(raceState.getSnapshot().session.sessionId).to.equal('4242:0');
    expect(raceState.getSnapshot().field[0].carNumber).to.equal('7');
    expect(persisted[0]).to.include({
      kind: 'session_start',
      sessionKey: '4242:0',
      trackName: 'Okayama',
      subSessionId: 4242,
    });
    expect(notified).to.include('session_event');
  });

  it('turns SDK-named stream entries into lap records with fuel use', async () => {
    await pipeline.onSessionEvent(sessionEvent());
    await drive(4);
    const laps = persisted
      .filter((r) => r.kind === 'lap')
      .map((r) => (r as Extract<PersistRecord, { kind: 'lap' }>).record);
    expect(laps.length).to.be.greaterThanOrEqual(4);
    const valid = laps.filter((l) => l.validForFuel);
    expect(valid.length).to.be.greaterThanOrEqual(3);
    for (const l of valid) expect(l.fuelUsed!).to.be.closeTo(2, 0.05);
    // Persisted under the player's car and the driver the car tracker knows.
    expect(laps.every((l) => l.carIdx === 0)).to.equal(true);
    expect(laps[laps.length - 1].driverId).to.equal('name:Jane');
    expect(persisted.some((r) => r.kind === 'stint' && r.carIdx === 0)).to.equal(true);
    const snap = pipeline.strategy.snapshot();
    expect(snap.fuel.tankCapacity).to.equal(40);
    expect(snap.fuel.perLapAverage!).to.be.closeTo(2, 0.05);
    expect(snap.pit.recommendation.fuelNeeded).to.not.equal(null);
    // Race state is fed from the same frames.
    expect(raceState.getSnapshot().hero?.fuelLevel).to.be.lessThan(30);
  });

  it('closes the session on an iRacing disconnect and on SessionNum change', async () => {
    await pipeline.onSessionEvent(sessionEvent());
    await pipeline.onLive(wire({ _ts: 1, SessionNum: 1, LapCompleted: 0 }));
    expect(store.getTelemetryState().sessionKey).to.equal('4242:1');
    expect(persisted.map((r) => r.kind)).to.deep.equal([
      'session_start',
      'session_end',
      'session_start',
    ]);
    await pipeline.onConnectionEvent(JSON.stringify({ status: 'Disconnected', ts: 2 }));
    expect(store.getTelemetryState().sessionKey).to.equal(null);
    expect(store.getTelemetryState().iracingConnected).to.equal(false);
    expect(persisted[persisted.length - 1]).to.include({
      kind: 'session_end',
      sessionKey: '4242:1',
    });
  });

  it('builds 1 Hz samples only for fresh data in a session', async () => {
    await pipeline.onSessionEvent(sessionEvent());
    await pipeline.onLive(
      wire({ _ts: 5, SessionTime: 1, Speed: 42, LapCompleted: 0, SessionNum: 0 }),
    );
    const st = store.getTelemetryState();
    const s = buildSample(st, st.liveReceivedAt! + 10);
    expect(s).to.include({ sessionKey: '4242:0', ts: 5, speed: 42 });
    expect(buildSample(st, st.liveReceivedAt! + 5_000), 'stale').to.equal(null);
  });

  it('ignores malformed payloads', async () => {
    await pipeline.onLive('not json');
    await pipeline.onSession('{');
    await pipeline.onSessionEvent('{');
    expect(persisted).to.deep.equal([]);
  });

  it('carries on the same session and stint after a restart', async () => {
    await pipeline.onSessionEvent(sessionEvent());
    await pipeline.onLive(wire({ _ts: 1, SessionNum: 2, PlayerCarIdx: 0, LapCompleted: 0 }));
    await pipeline.onSession(
      wire({ _ts: 2, CarIdxLapCompleted: [3], CarIdxPosition: [1], CarIdxOnPitRoad: [false] }),
    );
    expect(store.getTelemetryState().sessionKey).to.equal('4242:2');
    expect(raceState.getSnapshot().field[0].stintNo).to.equal(1);

    // The hub dies and a new process starts on the same Redis.
    store.resetTelemetryStore();
    raceState.resetRaceState();
    persisted = [];
    const restarted = new HubPipeline({ commandConn: redis, persist: (r) => persisted.push(r) });
    await restarted.recover();
    expect(restarted.tracker.currentKey).to.equal('4242:2');

    // The consumer replays the latest session event and live frame.
    await restarted.onSessionEvent(sessionEvent());
    await restarted.onLive(wire({ _ts: 3, SessionNum: 2, PlayerCarIdx: 0, LapCompleted: 3 }));
    await restarted.onSession(
      wire({ _ts: 4, CarIdxLapCompleted: [3], CarIdxPosition: [1], CarIdxOnPitRoad: [false] }),
    );
    expect(store.getTelemetryState().sessionKey).to.equal('4242:2');
    expect(persisted.map((r) => r.kind)).to.not.include.members(['session_start']);
    expect(persisted.filter((r) => r.kind === 'stint')).to.have.length(0);
    expect(raceState.getSnapshot().field[0]).to.include({ stintNo: 1, driverId: 'name:Jane' });
    expect(raceState.getSnapshot().session.sessionId).to.equal('4242:2');
  });

  it('starts clean when there is nothing to recover', async () => {
    await pipeline.recover();
    expect(pipeline.tracker.currentKey).to.equal(null);
  });
});
