import { expect } from 'chai';
import {
  assert,
  createStubInstance,
  match,
  restore,
  spy,
  stub,
  useFakeTimers,
  type SinonFakeTimers,
  type SinonStub,
  type SinonSpy,
  type SinonStubbedInstance,
} from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { fakeRedis } from '../../test/helpers/fake-redis.js';
import type { AnalysisPipeline, ChangeReason } from './analysis-pipeline.js';
import { SessionContext, type SessionContextDeps } from './session-context.js';
import { feedContext, type SessionFeed } from '../../test/helpers/session-feed.js';
import type { TelemetryStore } from './telemetry-store.js';
import type { RaceState } from './race-state.js';
import { RaceEventPublisher } from './race-event-publisher.js';
import { StrategyEngine } from './strategy-engine.js';
import { CheckpointStore, type CarCheckpointEntry } from './checkpoint-store.js';
import { buildSample } from '../utils/sampler.utils.js';
import type { PersistRecord } from '../types/persist-records.js';

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0);

/** Field-per-column payload as `parseEntries` reconstructs it (SDK names). */
const wire = (o: Record<string, unknown>) => JSON.stringify(o);

const driver = (carIdx: number, name: string, number: string) => ({
  car_idx: carIdx,
  user_name: name,
  car_number: number,
  team_name: '',
  car_class_id: 1,
  car_class_short_name: 'MX5',
  car_screen_name: 'MX-5',
  is_spectator: false,
  is_pace_car: false,
});

/** A session event as the publisher's `payload` JSON. */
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
    drivers: [driver(0, 'Jane', '7')],
    camera_groups: [{ group_num: 9, group_name: 'TV1' }],
    ...o,
  });

const disconnected = (o: Record<string, unknown> = {}) =>
  JSON.stringify({ status: 'Disconnected', ts: 2, ...o });

/** The context's wire handlers, as the router feeds it. */
type Fed = Omit<SessionFeed, 'clients'>;

type Kind = PersistRecord['kind'];
type RecordOf<K extends Kind> = Extract<PersistRecord, { kind: K }>;

// Ported from apps/hub-server/tests/unit/pipeline/hub-pipeline.test.ts. The hub's global telemetry store and race
// state are the injected `telemetry` and `race`; its `notify` dep is an `onChange` listener. The clock is frozen, as
// the hub's real clock barely moved within a test, and only moves where a scenario needs it to.
describe('AnalysisPipeline (wire format → session → analysis → persistence)', () => {
  let clock: SinonFakeTimers;
  let redis: ReturnType<typeof fakeRedis>;
  let telemetry: TelemetryStore;
  let race: RaceState;
  let events: SinonStubbedInstance<RaceEventPublisher>;
  let checkpoints: CheckpointStore;
  let logger: NamespacedLogger;
  let persist: SinonSpy<[PersistRecord], void>;
  let notified: ChangeReason[];
  let context: SessionContext;
  let feed: SessionFeed;
  /** The session's pipeline, fed wire payloads as the router does. */
  let pipeline: AnalysisPipeline & Fed;

  function build(
    store: CheckpointStore = checkpoints,
    extra: Partial<SessionContextDeps> = {},
  ): AnalysisPipeline & Fed {
    // No router in front: the context derives its base from each event, as one session's analysis did.
    context = new SessionContext({
      base: null,
      events,
      checkpoints: store,
      logger,
      persist,
      ...extra,
      now: () => Date.now(),
    });
    telemetry = context.telemetry;
    race = context.race;
    feed = feedContext(context, () => Date.now());
    const built = Object.assign(context.pipeline, {
      live: feed.live,
      session: feed.session,
      sessionEvent: feed.sessionEvent,
      connectionEvent: feed.connectionEvent,
    });
    built.onChange((reason) => notified.push(reason));
    return built;
  }

  const persisted = (): PersistRecord[] => persist.args.map(([r]) => r);
  const kinds = () => persisted().map((r) => r.kind);
  const of = <K extends Kind>(kind: K): Array<RecordOf<K>> =>
    persisted().filter((r): r is RecordOf<K> => r.kind === kind);
  const lapsOf = () => of('lap').map((r) => r.record);
  const stopsOf = () => of('pit_stop').map((r) => r.record);

  beforeEach(() => {
    clock = useFakeTimers({ now: NOW, toFake: ['Date'] });
    redis = fakeRedis();
    events = createStubInstance(RaceEventPublisher);
    events.publish.resolves();
    events.writeRaceState.resolves();
    checkpoints = new CheckpointStore(redis);
    logger = {
      info: stub(),
      warn: stub(),
      error: stub(),
      debug: stub(),
    } as unknown as NamespacedLogger;
    persist = spy((record: PersistRecord) => void record);
    notified = [];
    pipeline = build();
  });

  afterEach(() => {
    restore();
    clock.restore();
  });

  /** `laps` laps of `lapTime` s at 4 Hz live / 2 Hz session, burning `burn` L per lap from `startFuel`. */
  async function drive(laps: number, lapTime = 90, burn = 2, startFuel = 30) {
    let ts = 10_000;
    let t = 100;
    let fuel = startFuel;
    let lc = 0;
    for (let lap = 0; lap <= laps; lap++) {
      for (let i = 0; i < lapTime * 4; i++) {
        await pipeline.live(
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
          await pipeline.session(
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
    await pipeline.live(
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

  describe('ported hub scenarios', () => {
    it(`should open a session keyed by sub-session, seed the field and persist the session row when an active session event arrives ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      expect(telemetry.sessionKey).to.equal('4242:0');
      expect(race.getSnapshot().session?.sessionId).to.equal('4242:0');
      expect(race.getSnapshot().field[0].carNumber).to.equal('7');
      expect(persisted()[0]).to.include({
        kind: 'session_start',
        sessionKey: '4242:0',
        trackName: 'Okayama',
        subSessionId: 4242,
      });
      expect(notified).to.include('session_event');
    });

    it(`should hand every occupancy to the membership before it is queued ${TestTypes.ORCHESTRATION}`, async () => {
      const membership = {
        onSessionStarted: stub().resolves(),
        onSessionEnded: stub().resolves(),
        onOccupancy: stub().resolves(),
      };
      pipeline = build(checkpoints, { membership });
      await pipeline.sessionEvent(sessionEvent());

      await drive(1);

      const occupied = of('occupancy');
      expect(occupied.length).to.be.greaterThan(0);
      expect(membership.onOccupancy.args.map(([r]) => r)).to.deep.equal(occupied);
    });

    it(`should turn SDK-named stream entries into lap records with fuel use ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      await drive(4);

      const laps = lapsOf();
      expect(laps.length).to.be.greaterThanOrEqual(4);
      const valid = laps.filter((l) => l.validForFuel);
      expect(valid.length).to.be.greaterThanOrEqual(3);
      expect(valid.map((l) => Math.round(l.fuelUsed! * 10) / 10)).to.deep.equal(valid.map(() => 2));
      // Persisted under the player's car and the driver the car tracker knows.
      expect(laps.map((l) => l.carIdx)).to.deep.equal(laps.map(() => 0));
      expect(laps[laps.length - 1].driverId).to.equal('name:Jane');
      expect(persisted().some((r) => r.kind === 'stint' && r.carIdx === 0)).to.equal(true);
      const snap = pipeline.analysisOf(0)!.strategy.snapshot();
      expect(snap.fuel.tankCapacity).to.equal(40);
      expect(snap.fuel.perLapAverage!).to.be.closeTo(2, 0.05);
      expect(snap.pit.recommendation.fuelNeeded).to.not.equal(null);
      // Race state is fed from the same frames.
      expect(race.getSnapshot().hero?.fuelLevel).to.be.lessThan(30);
    });

    it(`should close the session on SessionNum change and on an iRacing disconnect ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      await pipeline.live(wire({ _ts: 1, SessionNum: 1, LapCompleted: 0 }));

      expect(telemetry.sessionKey).to.equal('4242:1');
      expect(kinds().filter((k) => k !== 'session_car')).to.deep.equal([
        'session_start',
        'session_end',
        'session_start',
      ]);
      // Each session gets its own class rows, under its own key.
      const carKeys = of('session_car').map((r) => r.sessionKey);
      expect(carKeys).to.include('4242:0').and.to.include('4242:1');

      await pipeline.connectionEvent(disconnected());

      expect(telemetry.sessionKey).to.equal(null);
      expect(telemetry.iracingConnected).to.equal(false);
      expect(persisted()[persisted().length - 1]).to.include({
        kind: 'session_end',
        sessionKey: '4242:1',
      });
    });

    it(`should take a session's type only from an event for that SessionNum ${TestTypes.ORCHESTRATION}`, async () => {
      const event = (session_type: string, session_num: number) =>
        sessionEvent({ session_type, session_num });
      const types = () => of('session_start').map((r) => [r.sessionKey, r.sessionType]);
      await pipeline.sessionEvent(event('Practice', 0));

      // SessionNum moves first: the last event still describes Practice.
      await pipeline.live(wire({ _ts: 1, SessionNum: 1 }));
      await pipeline.sessionEvent(event('Open Qualify', 1));
      await pipeline.sessionEvent(event('Open Qualify', 1));
      // The event moves first: it must not relabel Qualifying.
      await pipeline.sessionEvent(event('Race', 2));
      await pipeline.live(wire({ _ts: 2, SessionNum: 2 }));

      expect(types()).to.deep.equal([
        ['4242:0', 'Practice'],
        ['4242:1', null],
        ['4242:1', 'Open Qualify'],
        ['4242:2', 'Race'],
      ]);
    });

    it(`should leave the store ready for 1 Hz samples only for fresh data in a session ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      await pipeline.live(
        wire({ _ts: 5, SessionTime: 1, Speed: 42, LapCompleted: 0, SessionNum: 0 }),
      );

      expect(buildSample(telemetry, 0, telemetry.liveReceivedAt! + 10)).to.include({
        sessionKey: '4242:0',
        ts: 5,
        speed: 42,
      });
      expect(buildSample(telemetry, 0, telemetry.liveReceivedAt! + 5_000), 'stale').to.equal(null);
    });

    it(`should persist nothing when payloads are malformed ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.live('not json');
      await pipeline.session('{');
      await pipeline.sessionEvent('{');

      assert.notCalled(persist);
    });

    it(`should carry on the same session and stint after a restart ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      await pipeline.live(wire({ _ts: 1, SessionNum: 2, PlayerCarIdx: 0, LapCompleted: 0 }));
      await pipeline.session(
        wire({ _ts: 2, CarIdxLapCompleted: [3], CarIdxPosition: [1], CarIdxOnPitRoad: [false] }),
      );
      expect(telemetry.sessionKey).to.equal('4242:2');
      expect(race.getSnapshot().field[0].stintNo).to.equal(1);

      // The server dies and a new process starts on the same Redis.
      persist.resetHistory();
      const saved = new CheckpointStore(redis);
      const restarted = build(saved);
      await context.restore((await saved.loadIdentities())[0]);
      expect(restarted.tracker.currentKey).to.equal('4242:2');

      // The consumer replays the latest session event and live frame.
      await restarted.sessionEvent(sessionEvent());
      await restarted.live(wire({ _ts: 3, SessionNum: 2, PlayerCarIdx: 0, LapCompleted: 3 }));
      await restarted.session(
        wire({ _ts: 4, CarIdxLapCompleted: [3], CarIdxPosition: [1], CarIdxOnPitRoad: [false] }),
      );

      expect(telemetry.sessionKey).to.equal('4242:2');
      expect(kinds()).to.not.include('session_start');
      expect(of('stint')).to.have.length(0);
      expect(race.getSnapshot().field[0]).to.include({ stintNo: 1, driverId: 'name:Jane' });
      expect(race.getSnapshot().session?.sessionId).to.equal('4242:2');
    });

    it(`should notify camera only when the car on camera changes ${TestTypes.ORCHESTRATION}`, async () => {
      const live = (cam: number) =>
        pipeline.live(
          wire({ _ts: 1, SessionTime: 1, SessionNum: 0, PlayerCarIdx: 0, CamCarIdx: cam }),
        );

      await live(3);
      await live(3);
      expect(notified.filter((r) => r === 'camera')).to.have.length(0);

      await live(5);
      await live(5);
      expect(notified.filter((r) => r === 'camera')).to.have.length(1);
    });

    describe("the player's car has two writers", () => {
      const live = (ts: number, o: Record<string, unknown> = {}) =>
        pipeline.live(
          wire({ _ts: ts, SessionTime: ts / 1000, SessionNum: 0, PlayerCarIdx: 0, ...o }),
        );
      const session = (ts: number, lap: number, pit: boolean) =>
        pipeline.session(
          wire({
            _ts: ts,
            CarIdxLapCompleted: [lap],
            CarIdxLastLapTime: [88.5],
            CarIdxPosition: [1],
            CarIdxOnPitRoad: [pit],
          }),
        );

      beforeEach(async () => {
        await pipeline.sessionEvent(sessionEvent());
      });

      it(`should write each lap once, with StrategyEngine's detail, while the player is in the car ${TestTypes.ORCHESTRATION}`, async () => {
        await live(1000, { LapCompleted: 0 });
        await session(1000, 0, false);
        await live(2000, { LapCompleted: 0 });
        await live(3000, { LapCompleted: 1 });
        await session(3000, 1, false);
        await live(4000, { LapCompleted: 1 });

        const laps = lapsOf();
        expect(laps.map((l) => [l.carIdx, l.lap])).to.deep.equal([[0, 1]]);
        expect(laps[0].lapTime).to.be.closeTo(2, 0.01); // StrategyEngine's, from SessionTime
      });

      it(`should keep CarTracker's lap when the live stream had a gap ${TestTypes.ORCHESTRATION}`, async () => {
        await live(1000, { LapCompleted: 0 });
        await session(1000, 0, false);
        // The player leaves the car; the session stream sees the lap complete.
        await session(31_000, 1, false);
        // They come back, much later.
        await live(300_000, { LapCompleted: 2 });

        expect(lapsOf().map((l) => [l.carIdx, l.lap, l.lapTime])).to.deep.equal([[0, 1, 88.5]]);
      });

      it(`should write one pit stop with service detail when the stream was continuous ${TestTypes.ORCHESTRATION}`, async () => {
        await live(1000, { LapCompleted: 2, OnPitRoad: false });
        await session(1000, 2, false);
        await live(1500, { LapCompleted: 2, OnPitRoad: true });
        await session(1500, 2, true);
        await live(2000, { LapCompleted: 2, OnPitRoad: true, PlayerCarInPitStall: true });
        await live(2500, { LapCompleted: 2, OnPitRoad: false });
        await session(2500, 2, false);
        await pipeline.connectionEvent(disconnected({ ts: 9 }));

        const stops = stopsOf();
        expect(stops).to.have.length(1);
        expect(stops[0]).to.include({ carIdx: 0, serviced: true });
      });

      it(`should record the stop from CarTracker when the player was away for it ${TestTypes.ORCHESTRATION}`, async () => {
        await live(1000, { LapCompleted: 2, OnPitRoad: false });
        await session(1000, 2, false);
        await live(1500, { LapCompleted: 2, OnPitRoad: true });
        await session(1500, 2, true);
        // The player leaves the car in the stall; the car goes on without them.
        await session(40_000, 2, false);
        await live(90_000, { LapCompleted: 2, OnPitRoad: false });
        await pipeline.connectionEvent(disconnected({ ts: 9 }));

        const stops = stopsOf();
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

      it(`should keep the session's store to the field client's frames and record every client's ${TestTypes.ORCHESTRATION}`, async () => {
        await pipeline.sessionEvent(sessionEvent({ client_id: 'A' }));
        await pipeline.live(frame('A', 1, { Speed: 10 }));
        await pipeline.live(frame('B', 2, { Speed: 99 }));

        expect(telemetry.live?.speed).to.equal(10);
        expect(feed.clients.get('A')?.live?.speed).to.equal(10);
        expect(feed.clients.get('B')?.live?.speed).to.equal(99);
      });

      it(`should keep the session when another client leaves it ${TestTypes.ORCHESTRATION}`, async () => {
        await pipeline.sessionEvent(sessionEvent({ client_id: 'A' }));
        await pipeline.live(frame('A', 1));
        await pipeline.sessionEvent(JSON.stringify({ active: false, ts: 5, client_id: 'B' }));
        await pipeline.connectionEvent(disconnected({ ts: 6, client_id: 'B' }));

        expect(telemetry.sessionKey).to.equal('4242:0');
        expect(telemetry.iracingConnected).to.equal(true);
        expect(feed.clients.get('B')?.iracingConnected).to.equal(false);
      });

      it(`should hand the field to another client once the field client has been silent for 5 s ${TestTypes.ORCHESTRATION}`, async () => {
        await pipeline.live(frame('A', 1, { Speed: 10 }));
        clock.tick(4_000);
        await pipeline.live(frame('B', 2, { Speed: 20 }));
        expect(telemetry.live?.speed).to.equal(10);

        clock.tick(6_000);
        await pipeline.live(frame('B', 3, { Speed: 30 }));
        expect(telemetry.live?.speed).to.equal(30);

        clock.tick(1_000);
        await pipeline.live(frame('A', 4, { Speed: 40 }));
        expect(telemetry.live?.speed).to.equal(30);
      });

      it(`should treat entries without a client id as one legacy client ${TestTypes.ORCHESTRATION}`, async () => {
        await pipeline.live(wire({ _ts: 1, SessionTime: 1, SessionNum: 0, Speed: 7 }));

        expect(telemetry.live?.speed).to.equal(7);
        expect(feed.clients.clients.has('legacy')).to.equal(true);
      });
    });
  });

  // B is in A's car while A's driver is in it: B neither drives the field nor feeds the car.
  describe("entries from a client that is neither the field client nor its car's feeder", () => {
    const fromB = (o: Record<string, unknown>) =>
      wire({ _client: 'B', SessionTime: 100, PlayerCarIdx: 0, ...o });

    beforeEach(async () => {
      await pipeline.sessionEvent(sessionEvent({ client_id: 'A' }));
      await pipeline.live(
        wire({ _ts: 1, _client: 'A', SessionTime: 100, SessionNum: 0, PlayerCarIdx: 0 }),
      );
      persist.resetHistory();
      notified = [];
    });

    it(`should run no analysis and notify nothing when a live frame comes from another client ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.live(fromB({ _ts: 2, SessionNum: 1, CamCarIdx: 4 }));

      expect(pipeline.tracker.currentKey).to.equal('4242:0');
      assert.notCalled(persist);
      expect(notified).to.deep.equal([]);
    });

    it(`should run no analysis and notify nothing when a session frame comes from another client ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.session(
        fromB({ _ts: 2, CarIdxLapCompleted: [3], CarIdxPosition: [1], CarIdxOnPitRoad: [false] }),
      );

      assert.notCalled(persist);
      assert.notCalled(events.writeRaceState);
      expect(notified).to.deep.equal([]);
    });

    it(`should open no session and notify nothing when a session event comes from another client ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent({ client_id: 'B', sub_session_id: 9999 }));

      expect(pipeline.tracker.currentKey).to.equal('4242:0');
      assert.notCalled(persist);
      expect(notified).to.deep.equal([]);
    });

    it(`should end no session and notify nothing when a disconnect comes from another client ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.connectionEvent(disconnected({ client_id: 'B' }));

      expect(pipeline.tracker.currentKey).to.equal('4242:0');
      assert.notCalled(persist);
      expect(notified).to.deep.equal([]);
    });

    it(`should notify nothing when every payload is malformed ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.live('not json');
      await pipeline.session('{');
      await pipeline.sessionEvent('{');
      await pipeline.connectionEvent('{');

      expect(notified).to.deep.equal([]);
    });
  });

  describe('#onChange', () => {
    it(`should notify every subscribed listener ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = spy();
      pipeline.onChange(listener);

      await pipeline.live(wire({ _ts: 1, SessionNum: 0 }));

      assert.calledOnceWithExactly(listener, 'live');
      expect(notified).to.deep.equal(['live']);
    });

    it(`should stop notifying a listener once it unsubscribes ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = spy();
      const unsubscribe = pipeline.onChange(listener);

      unsubscribe();
      await pipeline.live(wire({ _ts: 1, SessionNum: 0 }));

      assert.notCalled(listener);
      expect(notified).to.deep.equal(['live']);
    });

    it(`should notify live and session for accepted telemetry frames ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.live(wire({ _ts: 1, SessionNum: 0 }));
      await pipeline.session(wire({ _ts: 1, FuelLevel: 20 }));

      expect(notified).to.deep.equal(['live', 'session']);
    });
  });

  describe('#connectionEvent', () => {
    beforeEach(async () => {
      await pipeline.sessionEvent(sessionEvent());
      persist.resetHistory();
    });

    it(`should end the session and clear the session key when iRacing disconnects ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.connectionEvent(disconnected());

      expect(pipeline.tracker.currentKey).to.equal(null);
      expect(telemetry.sessionKey).to.equal(null);
      expect(persisted()).to.deep.equal([
        { kind: 'session_end', sessionKey: '4242:0', endedAt: NOW },
      ]);
    });

    it(`should clear the identity checkpoint and expire the car checkpoint when iRacing disconnects ${TestTypes.ORCHESTRATION}`, async () => {
      expect(redis.hashes.get('hub:session-identities')).to.have.property('4242');

      await pipeline.connectionEvent(disconnected());
      await Promise.resolve();

      expect(redis.hashes.get('hub:session-identities') ?? {}).to.not.have.property('4242');
      expect(redis.ttl.get('hub:car-state:4242:0')).to.equal(86_400);
    });

    it(`should keep the session when iRacing connects ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.connectionEvent(JSON.stringify({ status: 'Connected', ts: 3 }));

      expect(telemetry.sessionKey).to.equal('4242:0');
      assert.notCalled(persist);
      expect(notified).to.include('connection');
    });
  });

  describe('the live frame handed to the session processor and car tracker', () => {
    const liveEntry = () =>
      wire({ _ts: 10_000, SessionTime: 100, SessionNum: 0, PlayerCarIdx: 0, Speed: 50 });
    const sessionEntry = () => wire({ _ts: 10_000, FuelLevel: 20 });

    it(`should pass the latest live frame when it arrived 2000 ms before the session frame ${TestTypes.ORCHESTRATION}`, async () => {
      const onSessionFrame = stub(pipeline.sessionProcessor, 'onSessionFrame').resolves();
      await pipeline.live(liveEntry());
      const live = telemetry.live;

      clock.tick(2_000);
      await pipeline.session(sessionEntry());

      expect(live).to.not.equal(null);
      assert.calledOnceWithExactly(onSessionFrame, match.object, live, null);
    });

    it(`should pass null when the latest live frame arrived 2001 ms before the session frame ${TestTypes.ORCHESTRATION}`, async () => {
      const onSessionFrame = stub(pipeline.sessionProcessor, 'onSessionFrame').resolves();
      await pipeline.live(liveEntry());

      clock.tick(2_001);
      await pipeline.session(sessionEntry());

      assert.calledOnceWithExactly(onSessionFrame, match.object, null, null);
    });

    it(`should pass null when no live frame has arrived ${TestTypes.ORCHESTRATION}`, async () => {
      const onSessionFrame = stub(pipeline.sessionProcessor, 'onSessionFrame').resolves();

      await pipeline.session(sessionEntry());

      assert.calledOnceWithExactly(onSessionFrame, match.object, null, null);
    });

    it(`should pass the last session event, which names the tire compounds ${TestTypes.ORCHESTRATION}`, async () => {
      const onSessionFrame = stub(pipeline.sessionProcessor, 'onSessionFrame').resolves();
      const info = {
        active: true,
        ts: 1,
        client_id: 'c',
        tire_compounds: [{ index: 0, name: 'Hard' }],
      } as never;
      telemetry.setSessionInfo(info);

      await pipeline.session(sessionEntry());

      assert.calledOnceWithExactly(onSessionFrame, match.object, null, info);
    });

    it(`should pass the car tracker the latest live frame when it arrived 2000 ms before the session frame ${TestTypes.ORCHESTRATION}`, async () => {
      const onSession = stub(pipeline.cars, 'onSession');
      await pipeline.live(liveEntry());
      const live = telemetry.live;

      clock.tick(2_000);
      await pipeline.session(sessionEntry());

      expect(live).to.not.equal(null);
      assert.calledOnceWithExactly(onSession, match.object, live, NOW + 2_000);
    });

    it(`should pass the car tracker null when the latest live frame arrived 2001 ms before the session frame ${TestTypes.ORCHESTRATION}`, async () => {
      const onSession = stub(pipeline.cars, 'onSession');
      await pipeline.live(liveEntry());

      clock.tick(2_001);
      await pipeline.session(sessionEntry());

      assert.calledOnceWithExactly(onSession, match.object, null, NOW + 2_001);
    });

    it(`should pass the car tracker null when no live frame has arrived ${TestTypes.ORCHESTRATION}`, async () => {
      const onSession = stub(pipeline.cars, 'onSession');

      await pipeline.session(sessionEntry());

      assert.calledOnceWithExactly(onSession, match.object, null, NOW);
    });
  });

  describe('#sessionEvent', () => {
    it(`should set the telemetry session key to the tracker's key ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent({ sub_session_id: 0, session_id: 77 }));

      expect(telemetry.sessionKey).to.equal('s77:0');
    });

    it(`should clear the telemetry session key and persist the end when the event is inactive ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      await pipeline.sessionEvent(JSON.stringify({ active: false, ts: 5 }));

      expect(telemetry.sessionKey).to.equal(null);
      expect(persisted()[persisted().length - 1]).to.deep.equal({
        kind: 'session_end',
        sessionKey: '4242:0',
        endedAt: NOW,
      });
    });

    it(`should save the new session's identity checkpoint ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      expect(JSON.parse(redis.hashes.get('hub:session-identities')!['4242'])).to.deep.equal({
        base: '4242',
        sessionNum: 0,
        key: '4242:0',
        clientId: 'legacy',
        savedAt: NOW,
      });
    });

    it(`should tell the membership a session opened, after its key is set ${TestTypes.ORCHESTRATION}`, async () => {
      const membership = {
        onSessionStarted: stub().resolves(),
        onSessionEnded: stub().resolves(),
        onOccupancy: stub().resolves(),
      };
      pipeline = build(checkpoints, { membership });
      let keyAtStart: string | null = 'unset';
      membership.onSessionStarted.callsFake(async () => {
        keyAtStart = telemetry.sessionKey;
      });

      await pipeline.sessionEvent(sessionEvent());

      assert.calledOnce(membership.onSessionStarted);
      expect(keyAtStart).to.equal('4242:0');
    });

    it(`should tell the membership the session ended ${TestTypes.ORCHESTRATION}`, async () => {
      const membership = {
        onSessionStarted: stub().resolves(),
        onSessionEnded: stub().resolves(),
        onOccupancy: stub().resolves(),
      };
      pipeline = build(checkpoints, { membership });
      await pipeline.sessionEvent(sessionEvent());

      await pipeline.sessionEvent(JSON.stringify({ active: false, ts: 5 }));

      assert.calledOnceWithExactly(membership.onSessionEnded, '4242:0');
    });

    it(`should tell transition listeners after the membership caught up ${TestTypes.ORCHESTRATION}`, async () => {
      const order: string[] = [];
      const membership = {
        onSessionStarted: stub().callsFake(async () => void order.push('membership')),
        onSessionEnded: stub().resolves(),
        onOccupancy: stub().resolves(),
      };
      pipeline = build(checkpoints, { membership });
      pipeline.onTransition((t) => order.push(`transition ${t.started}`));

      await pipeline.sessionEvent(sessionEvent());
      await new Promise((r) => setImmediate(r));

      expect(order).to.deep.equal(['membership', 'transition 4242:0']);
    });

    it(`should tell transition listeners when a session ends ${TestTypes.ORCHESTRATION}`, async () => {
      const transitions: unknown[] = [];
      pipeline.onTransition((t) => transitions.push(t.ended));
      await pipeline.sessionEvent(sessionEvent());

      await pipeline.sessionEvent(JSON.stringify({ active: false, ts: 5 }));
      await new Promise((r) => setImmediate(r));

      expect(transitions).to.include('4242:0');
    });

    it(`should log a failing transition listener ${TestTypes.ORCHESTRATION}`, async () => {
      pipeline.onTransition(() => {
        throw new Error('boom');
      });

      await pipeline.sessionEvent(sessionEvent());
      await new Promise((r) => setImmediate(r));

      assert.calledWith(logger.warn as never, 'A session transition listener failed');
    });

    it(`should stop hearing fuel settings once disposed ${TestTypes.ORCHESTRATION}`, () => {
      const stopListening = stub();
      const fuelSettings = {
        get: stub(),
        load: stub().resolves(null),
        onChange: stub().returns(stopListening),
      };
      const disposable = build(checkpoints, { fuelSettings });

      disposable.dispose();

      assert.calledOnce(stopListening);
    });

    it(`should set the tank capacity from an active event ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent({ fuel_max_ltr: 55, max_fuel_pct: 1 }));

      expect(pipeline.analysisOf(0)!.strategy.snapshot().fuel.tankCapacity).to.equal(55);
    });
  });

  describe("a Race session's planned end (Docs/Specs/schedule-forecast.md §2)", () => {
    const remaining = (ts: number, s: number | undefined) =>
      pipeline.session(wire({ _ts: ts, SessionTimeRemain: s, CarIdxLapCompleted: [0] }));

    it(`should persist the first frame's time plus the time remaining, once per session ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      await remaining(5_000, undefined);
      expect(kinds()).to.not.include('session_planned_end');
      await remaining(6_000, 3_600);
      await remaining(7_000, 3_599);
      expect(of('session_planned_end')).to.deep.equal([
        { kind: 'session_planned_end', sessionKey: '4242:0', plannedEndAt: 3_606_000 },
      ]);
      // The next session gets its own.
      await pipeline.sessionEvent(sessionEvent({ sub_session_id: 4343 }));
      await remaining(8_000, 1_800);
      expect(of('session_planned_end').map((r) => r.sessionKey)).to.deep.equal([
        '4242:0',
        '4343:0',
      ]);
    });

    it(`should persist nothing for a session that is not a Race ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent({ session_type: 'Practice' }));
      await remaining(6_000, 3_600);
      expect(kinds()).to.not.include('session_planned_end');
    });
  });

  describe('#recover', () => {
    let store: SinonStubbedInstance<CheckpointStore>;
    const identity = {
      base: '4242',
      sessionNum: 2,
      key: '4242:2',
      clientId: 'rig-1',
      savedAt: NOW,
    };

    beforeEach(() => {
      store = createStubInstance(CheckpointStore);
      store.loadCars.resolves(new Map());
      pipeline = build(store);
    });

    it(`should restore the session identity from its checkpoint ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.restore(identity);

      expect(pipeline.tracker.identity()).to.deep.equal({
        base: '4242',
        sessionNum: 2,
        key: '4242:2',
      });
      // A car's analysis made after the restore starts in the restored session.
      await pipeline.sessionEvent(sessionEvent());
      expect(pipeline.analysisOf(0)!.strategy.snapshot().sessionKey).to.equal('4242:2');
    });

    it(`should restore the car state saved under the recovered key ${TestTypes.ORCHESTRATION}`, async () => {
      const cars = new Map<number, CarCheckpointEntry>([
        [0, { occupant: null, exit: null, stint: null, lastStintNo: 3, onPit: false }],
      ]);
      store.loadCars.resolves(cars);
      const start = spy(pipeline.cars, 'start');
      const restoreCars = spy(pipeline.cars, 'restore');

      await pipeline.restore(identity);

      assert.calledOnceWithExactly(store.loadCars, '4242:2');
      assert.calledOnceWithExactly(start, '4242:2');
      assert.calledOnceWithExactly(restoreCars, cars);
      assert.callOrder(start, restoreCars);
    });

    it(`should give the session its restored key ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.restore(identity);

      expect(telemetry.sessionKey).to.equal('4242:2');
    });

    it(`should resolve without throwing when loading the car state fails ${TestTypes.ORCHESTRATION}`, async () => {
      store.loadCars.rejects(new Error('redis down'));

      const error = await pipeline.restore(identity).then(
        () => null,
        (err: unknown) => err,
      );

      expect(error).to.equal(null);
    });
  });

  describe('the player-car record merge (persistCarRecord)', () => {
    const live = (ts: number, o: Record<string, unknown> = {}) =>
      pipeline.live(
        wire({ _ts: ts, SessionTime: ts / 1000, SessionNum: 0, PlayerCarIdx: 0, ...o }),
      );
    const session = (ts: number, laps: number[], pits: boolean[]) =>
      pipeline.session(
        wire({
          _ts: ts,
          CarIdxLapCompleted: laps,
          CarIdxLastLapTime: laps.map(() => 88.5),
          CarIdxPosition: laps.map((_, i) => i + 1),
          CarIdxOnPitRoad: pits,
        }),
      );

    /** The player pits on lap 2 and leaves the car in the stall, so only CarTracker sees the stop end. */
    async function stopWhileAway() {
      await live(1000, { LapCompleted: 2, OnPitRoad: false });
      await session(1000, [2], [false]);
      await live(1500, { LapCompleted: 2, OnPitRoad: true });
      await session(1500, [2], [true]);
      await session(40_000, [2], [false]);
    }

    beforeEach(async () => {
      await pipeline.sessionEvent(
        sessionEvent({ drivers: [driver(0, 'Jane', '7'), driver(1, 'Bob', '12')] }),
      );
    });

    it(`should hold CarTracker's player pit stop for 500 ms ${TestTypes.ORCHESTRATION}`, async () => {
      await stopWhileAway();
      clock.tick(499);

      await session(40_500, [2], [false]);

      expect(stopsOf()).to.have.length(0);
    });

    it(`should persist the held player pit stop on the first session frame 500 ms later when StrategyEngine recorded none ${TestTypes.ORCHESTRATION}`, async () => {
      await stopWhileAway();
      clock.tick(500);

      await session(40_500, [2], [false]);

      const stops = stopsOf();
      expect(stops).to.have.length(1);
      expect(stops[0]).to.include({ carIdx: 0, lap: 2, serviced: null });
    });

    it(`should drop the held player pit stop when StrategyEngine recorded a stop on the same lap ${TestTypes.ORCHESTRATION}`, async () => {
      await live(1000, { LapCompleted: 2, OnPitRoad: false });
      await session(1000, [2], [false]);
      await live(1500, { LapCompleted: 2, OnPitRoad: true });
      await session(1500, [2], [true]);
      await live(2000, { LapCompleted: 2, OnPitRoad: true, PlayerCarInPitStall: true });
      await live(2500, { LapCompleted: 2, OnPitRoad: false });
      await session(2500, [2], [false]);
      clock.tick(500);

      await session(3000, [2], [false]);

      const stops = stopsOf();
      expect(stops).to.have.length(1);
      expect(stops[0]).to.include({ carIdx: 0, lap: 2, serviced: true });
    });

    it(`should persist one player pit stop on the session frame's lap when the live frames have no lap counter ${TestTypes.ORCHESTRATION}`, async () => {
      await live(1000, { OnPitRoad: false });
      await session(1000, [2], [false]);
      await live(1500, { OnPitRoad: true });
      await session(1500, [2], [true]);
      await live(2000, { OnPitRoad: true, PlayerCarInPitStall: true });
      await live(2500, { OnPitRoad: false });
      await session(2500, [2], [false]);
      clock.tick(500);

      await session(3000, [2], [false]);

      const stops = stopsOf();
      expect(stops).to.have.length(1);
      expect(stops[0]).to.include({ carIdx: 0, lap: 2, serviced: true });
    });

    it(`should persist CarTracker's player pit stop once when no source gives StrategyEngine a lap ${TestTypes.ORCHESTRATION}`, async () => {
      await live(1000, { OnPitRoad: false });
      await session(1000, [2], [false]);
      clock.tick(2_001);
      await live(3001, { OnPitRoad: true });
      await session(3001, [2], [true]);
      await live(3500, { OnPitRoad: true, PlayerCarInPitStall: true });
      await live(4000, { OnPitRoad: false });
      await session(4000, [2], [false]);
      clock.tick(500);

      await session(4500, [2], [false]);

      const stops = stopsOf();
      expect(stops).to.have.length(1);
      expect(stops[0]).to.include({ carIdx: 0, lap: 2, serviced: null });
    });

    it(`should flush the held player pit stop at once when the session ends ${TestTypes.ORCHESTRATION}`, async () => {
      await stopWhileAway();

      await pipeline.connectionEvent(disconnected());

      expect(stopsOf()).to.have.length(1);
    });

    it(`should drop CarTracker's player lap when StrategyEngine wrote that lap ${TestTypes.ORCHESTRATION}`, async () => {
      await live(1000, { LapCompleted: 0 });
      await session(1000, [0], [false]);
      await live(2000, { LapCompleted: 0 });
      await live(3000, { LapCompleted: 1 });
      await session(3000, [1], [false]);

      expect(lapsOf().filter((l) => l.carIdx === 0)).to.have.length(1);
    });

    it(`should persist another car's laps straight through ${TestTypes.ORCHESTRATION}`, async () => {
      await live(1000, { LapCompleted: 0 });
      await session(1000, [0, 4], [false, false]);
      await live(1100, { LapCompleted: 0 });
      await session(1100, [0, 5], [false, false]);

      expect(lapsOf().map((l) => [l.carIdx, l.lap, l.lapTime])).to.deep.equal([[1, 5, 88.5]]);
    });

    it(`should persist another car's pit stop without holding it ${TestTypes.ORCHESTRATION}`, async () => {
      await live(1000, { LapCompleted: 0 });
      await session(1000, [0, 4], [false, false]);
      await session(1100, [0, 4], [false, true]);
      await session(1200, [0, 4], [false, false]);

      expect(stopsOf().map((s) => [s.carIdx, s.lap])).to.deep.equal([[1, 4]]);
    });
  });

  describe('race events from completed laps', () => {
    it(`should publish hero:lap_complete for each completed lap under the session key ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      await drive(1);

      assert.calledWith(
        events.publish,
        match({
          type: 'hero:lap_complete',
          sessionId: '4242:0',
          lapNumber: 1,
          sessionTime: null,
          lapDistPct: null,
        }),
        '4242:0',
        NOW,
      );
    });

    it(`should carry the lap record as the hero:lap_complete payload ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      await drive(1);

      const call = events.publish.getCalls().find((c) => c.args[0].type === 'hero:lap_complete');
      expect(call?.args[0].payload).to.include({ sessionKey: '4242:0', lap: 1 });
    });

    it(`should publish hero:fuel_critical when less than one lap of fuel is left ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      await drive(3, 90, 2, 7);

      assert.calledWith(
        events.publish,
        match({
          type: 'hero:fuel_critical',
          sessionId: '4242:0',
          payload: match({ lapsOfFuel: match.number }),
        }),
        '4242:0',
        NOW,
      );
    });

    it(`should publish no hero:fuel_critical from an estimated fuel level ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      const real = pipeline.analysisOf(0)!.strategy.snapshot.bind(pipeline.analysisOf(0)!.strategy);
      stub(pipeline.analysisOf(0)!.strategy, 'snapshot').callsFake((now?: number) => {
        const snap = real(now);
        return { ...snap, fuel: { ...snap.fuel, source: 'estimated', lapsOfFuel: 0.5 } };
      });

      await drive(3);

      assert.neverCalledWith(events.publish, match({ type: 'hero:fuel_critical' }));
    });

    it(`should publish no hero:fuel_critical when plenty of fuel is left ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      await drive(3);

      assert.neverCalledWith(events.publish, match({ type: 'hero:fuel_critical' }));
    });

    it(`should notify lap for each lap the strategy engine completes ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());

      await drive(1);

      expect(notified.filter((r) => r === 'lap')).to.have.length.greaterThanOrEqual(1);
    });

    it(`should keep running when publishing hero:lap_complete fails ${TestTypes.ORCHESTRATION}`, async () => {
      events.publish
        .withArgs(match({ type: 'hero:lap_complete' }))
        .rejects(new Error('redis down'));
      await pipeline.sessionEvent(sessionEvent());

      await drive(2);

      expect(lapsOf().length).to.be.greaterThanOrEqual(2);
    });
  });

  describe('fuel settings', () => {
    const MX5 = { fuelPerLap: 2.2, stopFill: null };
    let get: SinonStub;
    let load: SinonStub;
    let changeListener:
      | ((
          car: string,
          track: string,
          s: { fuelPerLap: number | null; stopFill: number | null },
        ) => void)
      | undefined;
    let setFuelSettings: SinonStub;

    beforeEach(() => {
      get = stub().returns({ fuelPerLap: 2, stopFill: null });
      load = stub().resolves(MX5);
      const onChange = stub().callsFake((l: typeof changeListener) => {
        changeListener = l;
        return () => {};
      });
      pipeline = build(checkpoints, { fuelSettings: { get, load, onChange } });
      setFuelSettings = stub(StrategyEngine.prototype, 'setFuelSettings');
    });

    it(`should give the strategy the cached setting, then the stored one, for the session's car and track ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      await Promise.resolve();

      assert.calledWith(get, 'MX-5', 'Okayama');
      assert.calledWith(load, 'MX-5', 'Okayama');
      expect(setFuelSettings.args.map(([s]) => s)).to.deep.equal([
        { fuelPerLap: 2, stopFill: null },
        MX5,
      ]);
    });

    it(`should not read the setting again for another event of the same car and track ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      await pipeline.sessionEvent(sessionEvent({ ts: 2000 }));
      assert.calledOnce(load);
    });

    it(`should clear the setting when a session's car name is empty ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      await Promise.resolve();
      setFuelSettings.resetHistory();
      load.resetHistory();
      await pipeline.sessionEvent(sessionEvent({ ts: 2000, player_car_name: '' }));
      assert.calledOnceWithExactly(setFuelSettings, null);
      assert.notCalled(load);
    });

    it(`should apply a saved setting for the session's car and track at once ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      setFuelSettings.resetHistory();
      changeListener!('MX-5', 'Okayama', { fuelPerLap: 2.6, stopFill: 30 });
      assert.calledOnceWithExactly(setFuelSettings, { fuelPerLap: 2.6, stopFill: 30 });
    });

    it(`should ignore a saved setting for another car or track ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(sessionEvent());
      setFuelSettings.resetHistory();
      changeListener!('MX-5', 'Spa', { fuelPerLap: 2.6, stopFill: null });
      assert.notCalled(setFuelSettings);
    });
  });
  // Docs/Specs/per-car-analysis.md: every client in a session feeds its own car's analysis.
  describe('several clients in one session', () => {
    const roster = [
      { ...driver(0, 'Jane', '7'), user_id: 1000 },
      { ...driver(1, 'John', '8'), user_id: 1100 },
    ];
    const clientEvent = (client: string, car: number, user: number) =>
      sessionEvent({
        client_id: client,
        player_car_idx: car,
        player_user_id: user,
        drivers: roster,
      });

    interface Rig {
      id: string;
      car: number;
      burn: number;
      fuel: number;
      /** Whether the client's driver is in the car on this lap; out of the car it sends the lean stream. */
      inCar: (lap: number) => boolean;
    }

    /** `laps` laps of 90 s at 4 Hz live / 2 Hz session for every rig, the clock moving with the frames. */
    async function driveRigs(laps: number, rigs: Rig[]) {
      let t = 100;
      let lc = 0;
      for (let lap = 0; lap <= laps; lap++) {
        for (let i = 0; i < 360; i++) {
          for (const rig of rigs) {
            const inCar = rig.inCar(lc);
            const carFields = inCar
              ? { LapCompleted: lc, Lap: lc + 1, OnPitRoad: false, Speed: 50 }
              : {};
            await pipeline.live(
              wire({
                _client: rig.id,
                _ts: Date.now(),
                SessionTime: t,
                SessionNum: 0,
                PlayerCarIdx: rig.car,
                SessionFlags: 4,
                IsOnTrack: inCar,
                ...carFields,
              }),
            );
            if (i % 2 === 0) {
              await pipeline.session(
                wire({
                  _client: rig.id,
                  _ts: Date.now(),
                  ...(inCar ? { FuelLevel: rig.fuel } : {}),
                  SessionLapsRemain: 20 - lc,
                  CarIdxLapCompleted: [lc, lc],
                  CarIdxPosition: [1, 2],
                  CarIdxOnPitRoad: [false, false],
                }),
              );
            }
            if (inCar) rig.fuel -= rig.burn / 360;
          }
          clock.tick(250);
          t += 0.25;
        }
        lc++;
      }
    }

    const lapsOfCar = (car: number) =>
      lapsOf().filter((l) => l.carIdx === car && l.fuelUsed !== null);

    it(`should analyse each client's own car ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(clientEvent('jane', 0, 1000));
      await pipeline.sessionEvent(clientEvent('john', 1, 1100));

      await driveRigs(4, [
        { id: 'jane', car: 0, burn: 2, fuel: 30, inCar: () => true },
        { id: 'john', car: 1, burn: 3, fuel: 30, inCar: () => true },
      ]);

      expect(pipeline.analysisOf(0)!.strategy.snapshot().fuel.perLapAverage!).to.be.closeTo(
        2,
        0.05,
      );
      expect(pipeline.analysisOf(1)!.strategy.snapshot().fuel.perLapAverage!).to.be.closeTo(
        3,
        0.05,
      );
      expect(lapsOfCar(1).map((l) => l.driverId)).to.include('1100');
      expect(race.analysedCar(1)?.hero?.fuelLevel).to.be.lessThan(30);
      expect(race.getSnapshot().hero?.carIdx).to.equal(0);
    });

    it(`should keep one car's history across a swap between its team-mates' clients ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(clientEvent('jane', 0, 1000));
      await pipeline.sessionEvent(clientEvent('john', 0, 2000));

      await driveRigs(6, [
        { id: 'jane', car: 0, burn: 2, fuel: 30, inCar: (lap) => lap < 3 },
        { id: 'john', car: 0, burn: 2, fuel: 24, inCar: (lap) => lap >= 3 },
      ]);

      const laps = lapsOfCar(0);
      expect(laps.map((l) => l.driverId)).to.include.members(['1000', '2000']);
      expect([...pipeline.analyses.keys()]).to.deep.equal([0]);
      expect(pipeline.analysisOf(0)!.strategy.snapshot().fuel.perLapAverage!).to.be.closeTo(
        2,
        0.05,
      );
    });

    it(`should take the field from the first client only ${TestTypes.ORCHESTRATION}`, async () => {
      await pipeline.sessionEvent(clientEvent('jane', 0, 1000));
      await pipeline.sessionEvent(clientEvent('john', 1, 1100));

      expect(context.fieldClient()).to.equal('jane');
      expect(of('session_start')).to.have.length(1);
    });
  });

  describe('the next stop of a car whose driver sends no car data', () => {
    /** Ten-second laps: stints of 6 laps (the second ends at lap 13), each stop 60 s on pit road. */
    async function raceTwoStints(p: AnalysisPipeline & Fed) {
      await p.sessionEvent(sessionEvent());
      await p.live(wire({ _ts: 1000, SessionTime: 1, SessionNum: 0, PlayerCarIdx: 0 }));
      let ts = 1000;
      const at = async (lap: number, pit: boolean, seconds: number) => {
        ts += seconds * 1000;
        clock.tick(seconds * 1000);
        await p.session(
          wire({
            _ts: ts,
            SessionTime: ts / 1000,
            SessionLapsRemain: 100 - lap,
            CarIdxLapCompleted: [lap],
            CarIdxPosition: [1],
            CarIdxOnPitRoad: [pit],
          }),
        );
      };
      for (let lap = 0; lap <= 18; lap++) {
        await at(lap, false, 10);
        if (lap === 6 || lap === 13) {
          await at(lap, true, 2);
          await at(lap, true, 60);
          await at(lap, false, 2);
        }
      }
    }
    const nextStopOf = (p: AnalysisPipeline) => p.analysisOf(0)!.strategy.snapshot().pit.nextStop!;

    it(`should predict it from the stints it watched ${TestTypes.ORCHESTRATION}`, async () => {
      await raceTwoStints(pipeline);
      expect(nextStopOf(pipeline)).to.include({
        stintSource: 'seen',
        fromLap: 13,
        currentLap: 18,
        basis: 'stint',
      });
      expect(nextStopOf(pipeline).pitLap).to.be.within(19, 20);
    });

    it(`should pick the stints up from the database after a restart ${TestTypes.ORCHESTRATION}`, async () => {
      const stopHistory = stub().resolves({
        stints: [
          { stintNo: 1, startLap: 0, endLap: 6, closedReason: 'pit_entry' },
          { stintNo: 2, startLap: 6, endLap: 13, closedReason: 'pit_entry' },
        ],
        stopDurations: new Map(),
        marks: new Map(),
        earlier: { fuelPerLap: null, lapTime: null },
      });
      // The seed keeps new stints numbered after the stored ones, so neither overwrites the other.
      const stintSeed = stub().resolves(new Map([[0, 2]]));
      const restarted = build(checkpoints, { stopHistory, stintSeed });
      await restarted.sessionEvent(sessionEvent());
      await restarted.live(wire({ _ts: 1000, SessionTime: 1, SessionNum: 0, PlayerCarIdx: 0 }));
      await restarted.session(
        wire({ _ts: 2000, CarIdxLapCompleted: [15], CarIdxOnPitRoad: [false] }),
      );
      assert.calledWith(stopHistory, '4242:0', 0);
      expect(nextStopOf(restarted)).to.include({ stintSource: 'seen', fromLap: 13 });
    });

    it(`should carry on from memory when the database is down ${TestTypes.ORCHESTRATION}`, async () => {
      const down = build(checkpoints, { stopHistory: stub().rejects(new Error('down')) });
      await raceTwoStints(down);
      expect(nextStopOf(down)).to.include({ stintSource: 'seen', fromLap: 13 });
    });
  });
});
