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
    expect(persisted.map((r) => r.kind).filter((k) => k !== 'session_car')).to.deep.equal([
      'session_start',
      'session_end',
      'session_start',
    ]);
    // Each session gets its own class rows, under its own key.
    const carKeys = persisted.flatMap((r) => (r.kind === 'session_car' ? [r.sessionKey] : []));
    expect(carKeys).to.include('4242:0').and.to.include('4242:1');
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

  describe("the player's car has two writers", () => {
    const live = (ts: number, o: Record<string, unknown> = {}) =>
      pipeline.onLive(
        wire({ _ts: ts, SessionTime: ts / 1000, SessionNum: 0, PlayerCarIdx: 0, ...o }),
      );
    const session = (ts: number, lap: number, pit: boolean) =>
      pipeline.onSession(
        wire({
          _ts: ts,
          CarIdxLapCompleted: [lap],
          CarIdxLastLapTime: [88.5],
          CarIdxPosition: [1],
          CarIdxOnPitRoad: [pit],
        }),
      );
    const of = (kind: 'lap' | 'pit_stop') =>
      persisted.filter((r) => r.kind === kind).map((r) => (r as any).record);

    beforeEach(async () => {
      await pipeline.onSessionEvent(sessionEvent());
    });

    it("writes each lap once while the player is in the car, with StrategyEngine's detail", async () => {
      await live(1000, { LapCompleted: 0 });
      await session(1000, 0, false);
      await live(2000, { LapCompleted: 0 });
      await live(3000, { LapCompleted: 1 });
      await session(3000, 1, false);
      await live(4000, { LapCompleted: 1 });
      const laps = of('lap');
      expect(laps.map((l) => [l.carIdx, l.lap])).to.deep.equal([[0, 1]]);
      expect(laps[0].lapTime).to.be.closeTo(2, 0.01); // StrategyEngine's, from SessionTime
    });

    it("keeps CarTracker's lap when the live stream had a gap", async () => {
      await live(1000, { LapCompleted: 0 });
      await session(1000, 0, false);
      // The player leaves the car; the session stream sees the lap complete.
      await session(31_000, 1, false);
      // They come back, much later.
      await live(300_000, { LapCompleted: 2 });
      const laps = of('lap');
      expect(laps.map((l) => [l.carIdx, l.lap, l.lapTime])).to.deep.equal([[0, 1, 88.5]]);
    });

    it('writes one pit stop with service detail when the stream was continuous', async () => {
      await live(1000, { LapCompleted: 2, OnPitRoad: false });
      await session(1000, 2, false);
      await live(1500, { LapCompleted: 2, OnPitRoad: true });
      await session(1500, 2, true);
      await live(2000, { LapCompleted: 2, OnPitRoad: true, PlayerCarInPitStall: true });
      await live(2500, { LapCompleted: 2, OnPitRoad: false });
      await session(2500, 2, false);
      await pipeline.onConnectionEvent(JSON.stringify({ status: 'Disconnected', ts: 9 }));
      const stops = of('pit_stop');
      expect(stops).to.have.length(1);
      expect(stops[0]).to.include({ carIdx: 0, serviced: true });
    });

    it('records the stop from CarTracker when the player was away for it', async () => {
      await live(1000, { LapCompleted: 2, OnPitRoad: false });
      await session(1000, 2, false);
      await live(1500, { LapCompleted: 2, OnPitRoad: true });
      await session(1500, 2, true);
      // The player leaves the car in the stall; the car goes on without them.
      await session(40_000, 2, false);
      await live(90_000, { LapCompleted: 2, OnPitRoad: false });
      await pipeline.onConnectionEvent(JSON.stringify({ status: 'Disconnected', ts: 9 }));
      const stops = of('pit_stop');
      expect(stops).to.have.length(1);
      expect(stops[0]).to.include({ carIdx: 0, serviced: null, lap: 2 });
    });
  });

  describe('several clients', () => {
    const frame = (client: string, ts: number, extra: Record<string, unknown> = {}) =>
      wire({
        _ts: ts,
        _client: client,
        SessionTime: 100,
        SessionNum: 0,
        PlayerCarIdx: 0,
        ...extra,
      });

    it('follows the first client and records the others without driving the pipeline', async () => {
      await pipeline.onSessionEvent(sessionEvent({ client_id: 'A' }));
      await pipeline.onLive(frame('A', 1, { Speed: 10 }));
      await pipeline.onLive(frame('B', 2, { Speed: 99 }));
      const t = store.getTelemetryState();
      expect(t.live?.speed).to.equal(10);
      expect(t.clients.get('A')?.live?.speed).to.equal(10);
      expect(t.clients.get('B')?.live?.speed).to.equal(99);
    });

    it("ignores another client's inactive and disconnect events", async () => {
      await pipeline.onSessionEvent(sessionEvent({ client_id: 'A' }));
      await pipeline.onLive(frame('A', 1));
      await pipeline.onSessionEvent(JSON.stringify({ active: false, ts: 5, client_id: 'B' }));
      await pipeline.onConnectionEvent(
        JSON.stringify({ status: 'Disconnected', ts: 6, client_id: 'B' }),
      );
      const t = store.getTelemetryState();
      expect(t.sessionKey).to.equal('4242:0');
      expect(t.iracingConnected).to.equal(true);
      expect(t.clients.get('B')?.iracingConnected).to.equal(false);
    });

    it('hands over to another client once the accepted one has been silent for 5 s', async () => {
      const realNow = Date.now;
      let now = 1_000_000;
      Date.now = () => now;
      try {
        await pipeline.onLive(frame('A', 1, { Speed: 10 }));
        now += 4_000;
        await pipeline.onLive(frame('B', 2, { Speed: 20 }));
        expect(store.getTelemetryState().live?.speed).to.equal(10);
        now += 6_000;
        await pipeline.onLive(frame('B', 3, { Speed: 30 }));
        expect(store.getTelemetryState().live?.speed).to.equal(30);
        now += 1_000;
        await pipeline.onLive(frame('A', 4, { Speed: 40 }));
        expect(store.getTelemetryState().live?.speed).to.equal(30);
      } finally {
        Date.now = realNow;
      }
    });

    it('treats entries without a client id as one legacy client', async () => {
      await pipeline.onLive(wire({ _ts: 1, SessionTime: 1, SessionNum: 0, Speed: 7 }));
      expect(store.getTelemetryState().live?.speed).to.equal(7);
      expect(store.getTelemetryState().clients.has('legacy')).to.equal(true);
    });
  });

  it('notifies camera only when the car on camera changes', async () => {
    const live = (cam: number) =>
      pipeline.onLive(
        wire({ _ts: 1, SessionTime: 1, SessionNum: 0, PlayerCarIdx: 0, CamCarIdx: cam }),
      );
    await live(3);
    await live(3);
    expect(notified.filter((r) => r === 'camera')).to.have.length(0);
    await live(5);
    await live(5);
    expect(notified.filter((r) => r === 'camera')).to.have.length(1);
  });

  describe("a Race session's planned end", () => {
    const remaining = (ts: number, s: number | undefined) =>
      pipeline.onSession(wire({ _ts: ts, SessionTimeRemain: s, CarIdxLapCompleted: [0] }));
    const plannedEnds = () => persisted.filter((r) => r.kind === 'session_planned_end');

    it("persists the first frame's time plus the time remaining, once per session", async () => {
      await pipeline.onSessionEvent(sessionEvent());
      await remaining(5_000, undefined);
      expect(plannedEnds()).to.have.length(0);
      await remaining(6_000, 3_600);
      await remaining(7_000, 3_599);
      expect(plannedEnds()).to.deep.equal([
        { kind: 'session_planned_end', sessionKey: '4242:0', plannedEndAt: 3_606_000 },
      ]);
      await pipeline.onSessionEvent(sessionEvent({ sub_session_id: 4343 }));
      await remaining(8_000, 1_800);
      expect(plannedEnds().map((r) => (r as { sessionKey: string }).sessionKey)).to.deep.equal([
        '4242:0',
        '4343:0',
      ]);
    });

    it('persists nothing for a session that is not a Race', async () => {
      await pipeline.onSessionEvent(sessionEvent({ session_type: 'Practice' }));
      await remaining(6_000, 3_600);
      expect(plannedEnds()).to.have.length(0);
    });
  });
});
