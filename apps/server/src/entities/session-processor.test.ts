import { expect } from 'chai';
import {
  assert,
  createStubInstance,
  match,
  restore,
  spy,
  useFakeTimers,
  type SinonStubbedInstance,
} from 'sinon';
import type {
  EventType,
  LiveFrame,
  SessionEvent,
  SessionFrame,
  SessionPhase,
  SessionState,
} from '@iracing-engineer/types';
import { SessionFlags } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { SessionProcessor, derivePhase } from './session-processor.js';
import { FuelModelEngine } from './fuel-model.js';
import { TireModelEngine } from './tire-model.js';
import { GapModelEngine } from './gap-model.js';
import { RaceState } from './race-state.js';
import { RaceEventPublisher } from './race-event-publisher.js';
import { CarStatusTracker } from './car-status.js';

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0);
/** A session event naming the compounds `CarIdxTireCompound` indexes into. */
const COMPOUNDS = { tire_compounds: [{ index: 0, name: 'Hard' }, { index: 2, name: 'Soft' }] } as unknown as SessionEvent;

const HERO = 1;

// The hub's frame builders (tests/unit/analysis/sim.ts), with every field.
function liveFrame(p: Partial<LiveFrame> & { ts: number }): LiveFrame {
  return {
    clientId: null,
    sessionTime: null,
    sessionNum: 0,
    sessionState: 4,
    sessionFlags: 0,
    playerCarIdx: 0,
    lap: null,
    lapCompleted: null,
    lapDistPct: null,
    onPitRoad: false,
    inPitStall: false,
    pitstopActive: false,
    isOnTrack: true,
    playerCarMyIncidentCount: null,
    playerCarTeamIncidentCount: null,
    playerCarDriverIncidentCount: null,
    pitSvFuel: null,
    speed: 50,
    gear: 4,
    rpm: 7000,
    throttle: 1,
    brake: 0,
    latAccel: 0,
    longAccel: 0,
    camCarIdx: null,
    camGroupNumber: null,
    camCameraNumber: null,
    carIdxLapDistPct: [],
    carIdxTrackSurface: [],
    ...p,
  };
}

function sessionFrame(p: Partial<SessionFrame> & { ts: number }): SessionFrame {
  return {
    clientId: null,
    fuelLevel: null,
    fuelLevelPct: null,
    fuelUsePerHour: null,
    waterTemp: null,
    oilTemp: null,
    lapLastLapTime: null,
    lapBestLapTime: null,
    lapCurrentLapTime: null,
    lapDeltaToBestLap: null,
    sessionLapsRemain: null,
    sessionTimeRemain: null,
    incidentCount: null,
    playerCarPosition: null,
    playerCarClassPosition: null,
    pitSvFlags: null,
    pitRepairLeft: null,
    pitOptRepairLeft: null,
    carIdxPosition: [],
    carIdxClassPosition: [],
    carIdxLapCompleted: [],
    carIdxLastLapTime: [],
    carIdxBestLapTime: [],
    carIdxEstTime: [],
    carIdxF2Time: [],
    carIdxOnPitRoad: [],
    carIdxTireCompound: [],
    carIdxFastRepairsUsed: [],
    ...p,
  };
}

/** Two cars on lap 5, P1 and P2, far apart, both on track. */
function twoCars(p: Partial<SessionFrame> = {}): SessionFrame {
  return sessionFrame({
    ts: 1,
    carIdxPosition: [1, 2],
    carIdxClassPosition: [1, 2],
    carIdxLapCompleted: [5, 5],
    carIdxF2Time: [0, 30],
    carIdxOnPitRoad: [false, false],
    carIdxTireCompound: [0, 0],
    ...p,
  });
}

function session(overrides: Partial<SessionState> = {}): SessionState {
  return {
    sessionId: '555:0',
    trackName: 'Watkins Glen Boot',
    trackLengthMeters: 0,
    sessionType: 'Race',
    sessionPhase: 'PreSession',
    lapsTotal: null,
    lapsRemaining: null,
    timeRemaining: null,
    flags: 0,
    weather: { tempCelsius: 0, humidity: 0, windSpeedMs: 0, skies: 'Clear' },
    sessionStartWallClock: 1719619200000,
    playerCarIdx: HERO,
    ...overrides,
  };
}

function stubPublisher(): SinonStubbedInstance<RaceEventPublisher> {
  const events = createStubInstance(RaceEventPublisher);
  events.publish.resolves();
  events.writeRaceState.resolves();
  return events;
}

describe('SessionProcessor', () => {
  // A real RaceState stands in for the hub's global race-state module; the publisher is stubbed.
  let race: RaceState;
  let events: SinonStubbedInstance<RaceEventPublisher>;

  beforeEach(() => {
    race = new RaceState();
    events = stubPublisher();
  });

  afterEach(() => {
    restore();
  });

  describe('pitWindowOpen (T045, FR-029)', () => {
    it(`pitWindowOpen === false when fuelDeficit > 0 (fuel short) ${TestTypes.UNIT}`, async () => {
      const fuel = new FuelModelEngine({ windowSize: 5 });
      const tire = new TireModelEngine();
      const gap = new GapModelEngine();
      const proc = new SessionProcessor(race, events, fuel, tire, gap);

      // 5 laps of fuel data
      let f = 10.0;
      const burn = 2.8;
      for (let i = 0; i < 5; i++) {
        fuel.onLapCompletion(f, f - burn, 90, false, false);
        f -= burn;
      }
      tire.onLapCompletion(90, false, false);
      tire.onLapCompletion(90.1, false, false);

      // 20 laps remaining but only ~0.7L fuel left → fuelDeficit > 0
      fuel.setSessionContext({ lapsRemaining: 20, timeRemaining: null });

      const signals = proc.evaluatePitWindow();
      expect(signals.pitWindowOpen).to.be.false;
    });

    it(`pitWindowOpen === true when fuelDeficit === 0 AND lapAge > 5 ${TestTypes.UNIT}`, async () => {
      const fuel = new FuelModelEngine({ windowSize: 5 });
      const tire = new TireModelEngine();
      const gap = new GapModelEngine();
      const proc = new SessionProcessor(race, events, fuel, tire, gap);

      // 5 laps of fuel data at 2.8L/lap
      let f = 45.0;
      const burn = 2.8;
      for (let i = 0; i < 5; i++) {
        fuel.onLapCompletion(f, f - burn, 90, false, false);
        f -= burn;
      }
      // Remaining fuel exactly matches remaining laps (fuelDeficit ≈ 0)
      const fuelLeft = f;
      const lapsLeft = Math.floor(fuelLeft / burn);
      fuel.setSessionContext({ lapsRemaining: lapsLeft, timeRemaining: null });

      // Tires are old (lapAge > 5)
      for (let i = 0; i < 7; i++) {
        tire.onLapCompletion(90 + i * 0.05, false, false);
      }

      const signals = proc.evaluatePitWindow();
      expect(signals.pitWindowOpen).to.be.true;
    });

    it(`pitWindowOpen === false when fuelDeficit is unknown AND lapAge > 5 ${TestTypes.UNIT}`, async () => {
      const fuel = new FuelModelEngine({ windowSize: 5 });
      const tire = new TireModelEngine();
      const gap = new GapModelEngine();
      const proc = new SessionProcessor(race, events, fuel, tire, gap);

      // No lap of fuel data, so the deficit is null; tires are old.
      for (let i = 0; i < 7; i++) {
        tire.onLapCompletion(90 + i * 0.05, false, false);
      }

      const signals = proc.evaluatePitWindow();
      expect(signals.pitWindowOpen).to.be.false;
    });

    it(`pitWindowOpen === false when fuelDeficit < 0 AND degradationSignal === "nominal" AND lapAge ≤ 5 ${TestTypes.UNIT}`, async () => {
      const fuel = new FuelModelEngine({ windowSize: 5 });
      const tire = new TireModelEngine();
      const gap = new GapModelEngine();
      const proc = new SessionProcessor(race, events, fuel, tire, gap);

      let f = 45.0;
      const burn = 2.8;
      for (let i = 0; i < 5; i++) {
        fuel.onLapCompletion(f, f - burn, 90, false, false);
        f -= burn;
      }
      // Very few laps remaining → fuel surplus (fuelDeficit < 0)
      fuel.setSessionContext({ lapsRemaining: 3, timeRemaining: null });

      // Tires are fresh (lapAge ≤ 5) and nominal
      for (let i = 0; i < 3; i++) {
        tire.onLapCompletion(90 + i * 0.05, false, false);
      }

      const signals = proc.evaluatePitWindow();
      expect(signals.pitWindowOpen).to.be.false;
    });
  });

  describe('FR-006 FieldState seed (T046)', () => {
    it(`all carIdx keys appear in FieldState even if only 1 car sends telemetry ${TestTypes.UNIT}`, async () => {
      const fuel = new FuelModelEngine({ windowSize: 5 });
      const tire = new TireModelEngine();
      const gap = new GapModelEngine();
      const proc = new SessionProcessor(race, events, fuel, tire, gap);

      // Simulate session event with 3 cars
      proc.seedFieldState([
        { carIdx: 0, userName: 'Driver 0', carNumber: '0', teamName: '', carClassID: 4074 },
        { carIdx: 1, userName: 'Driver 1', carNumber: '1', teamName: '', carClassID: 4074 },
        { carIdx: 2, userName: 'Driver 2', carNumber: '2', teamName: '', carClassID: 4074 },
      ]);

      const snapshot = race.getSnapshot();
      expect(snapshot.field).to.have.property('0');
      expect(snapshot.field).to.have.property('1');
      expect(snapshot.field).to.have.property('2');
    });
  });

  // Added in the port: the cycle itself, which the hub suite did not cover.

  describe('seedFieldState', () => {
    it(`should update the identity of a car already in the field and keep its race data ${TestTypes.UNIT}`, () => {
      const proc = new SessionProcessor(
        race,
        events,
        new FuelModelEngine(),
        new TireModelEngine(),
        new GapModelEngine(),
      );
      proc.seedFieldState([
        { carIdx: 0, userName: 'Jane', carNumber: '7', teamName: 'A', carClassID: 1 },
      ]);
      race.updateCarState(0, { position: 3 });

      proc.seedFieldState([
        { carIdx: 0, userName: 'John', carNumber: '7', teamName: 'A', carClassID: 1 },
      ]);

      expect(race.getSnapshot().field[0]).to.deep.include({ driverName: 'John', position: 3 });
    });
  });

  describe('onSessionFrame', () => {
    let fuel: FuelModelEngine;
    let tire: TireModelEngine;
    let gap: GapModelEngine;
    let proc: SessionProcessor;

    beforeEach(() => {
      useFakeTimers({ now: NOW, toFake: ['Date'] });
      fuel = new FuelModelEngine();
      tire = new TireModelEngine();
      gap = new GapModelEngine();
      proc = new SessionProcessor(race, events, fuel, tire, gap);
      race.setSession(session());
    });

    function publishedTypes(): EventType[] {
      return events.publish.args.map(([event]) => event.type);
    }

    it(`should do nothing when no session has started ${TestTypes.ORCHESTRATION}`, async () => {
      race.reset();

      await proc.onSessionFrame(twoCars(), null);

      expect(race.getSnapshot().field).to.deep.equal({});
      assert.notCalled(events.publish);
      assert.notCalled(events.writeRaceState);
    });

    it(`should add a placeholder car for each telemetry slot missing from the field ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);

      expect(race.getSnapshot().field[0]).to.deep.include({
        carIdx: 0,
        driverName: 'Car 0',
        carNumber: '0',
        teamName: '',
        carClassId: 0,
      });
    });

    it(`should keep the seeded identity of a known car ${TestTypes.ORCHESTRATION}`, async () => {
      proc.seedFieldState([
        { carIdx: 0, userName: 'Jane', carNumber: '007', teamName: 'J', carClassID: 4029 },
      ]);

      await proc.onSessionFrame(twoCars(), null);

      expect(race.getSnapshot().field[0]).to.deep.include({
        driverName: 'Jane',
        carNumber: '007',
      });
    });

    it(`should copy each car's timing from the session frame and the latest live frame ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(
        twoCars({
          carIdxClassPosition: [2, 1],
          carIdxLastLapTime: [91.2, 92.3],
          carIdxBestLapTime: [90.1, 90.9],
          carIdxEstTime: [45.5, 44.0],
          carIdxFastRepairsUsed: [1, 0],
        }),
        liveFrame({
          ts: 1,
          sessionTime: 200,
          carIdxLapDistPct: [0.5, 0.4],
          carIdxTrackSurface: [3, 1],
        }),
      );

      expect(race.getSnapshot().field[0]).to.deep.include({
        lapCompleted: 5,
        position: 1,
        classPosition: 2,
        lapDistPct: 0.5,
        onPitRoad: false,
        gapToLeader: 0,
        lastLapTime: 91.2,
        bestLapTime: 90.1,
        estimatedLapTime: 45.5,
        trackSurface: 3,
        fastRepairsUsed: 1,
        lapsSinceLastPit: null,
      });
    });

    it(`should take the first frame as the baseline and publish no pit or position events ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars({ carIdxOnPitRoad: [true, false] }), null);

      expect(publishedTypes()).to.deep.equal([]);
    });

    it(`should publish competitor:pit_entry and record the stop when another car enters pit road ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 1, sessionTime: 199 }));

      await proc.onSessionFrame(
        twoCars({ carIdxOnPitRoad: [true, false] }),
        liveFrame({ ts: 2, sessionTime: 200, carIdxLapDistPct: [0.98, 0.5] }),
      );

      assert.calledOnceWithExactly(
        events.publish,
        {
          type: 'competitor:pit_entry',
          sessionId: '555:0',
          sessionTime: 200,
          lapNumber: 5,
          lapDistPct: 0.98,
          payload: { lapNumber: 5, carIdx: 0 },
        },
        '555:0',
        NOW,
      );
      expect(race.getSnapshot().field[0]).to.deep.include({
        onPitRoad: true,
        pitEntryTime: 200,
        lastPitLap: 5,
        pitStops: 1,
        lapsSinceLastPit: 0,
      });
    });

    it(`should publish hero:pit_entry when the player's car enters pit road ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);

      await proc.onSessionFrame(twoCars({ carIdxOnPitRoad: [false, true] }), null);

      expect(publishedTypes()).to.deep.equal(['hero:pit_entry']);
    });

    it(`should publish hero:pit_exit with the time on pit road and start a new tyre stint ${TestTypes.ORCHESTRATION}`, async () => {
      tire.onLapCompletion(90, false, false);
      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 1, sessionTime: 190 }));
      await proc.onSessionFrame(
        twoCars({ carIdxOnPitRoad: [false, true] }),
        liveFrame({ ts: 2, sessionTime: 200 }),
      );
      events.publish.resetHistory();

      await proc.onSessionFrame(
        twoCars({ carIdxLapCompleted: [5, 6], carIdxTireCompound: [0, 2] }),
        liveFrame({ ts: 3, sessionTime: 230, carIdxLapDistPct: [0.5, 0.05] }),
        COMPOUNDS,
      );

      assert.calledOnceWithExactly(
        events.publish,
        {
          type: 'hero:pit_exit',
          sessionId: '555:0',
          sessionTime: 230,
          lapNumber: 6,
          lapDistPct: 0.05,
          payload: { lapNumber: 6, carIdx: HERO, estimatedPitDuration: 30 },
        },
        '555:0',
        NOW,
      );
      expect(tire.getSnapshot()).to.deep.include({ compound: 'Soft', lapAge: 0 });
      expect(race.getSnapshot().field[HERO]).to.deep.include({
        pitExitTime: 230,
        estimatedPitDuration: 30,
        lapsSinceLastPit: 1,
      });
    });

    it(`should publish a pit entry with no session time or position when there is no fresh live frame ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);

      await proc.onSessionFrame(twoCars({ carIdxOnPitRoad: [false, true] }), null);

      assert.calledOnceWithExactly(
        events.publish,
        {
          type: 'hero:pit_entry',
          sessionId: '555:0',
          sessionTime: null,
          lapNumber: 5,
          lapDistPct: null,
          payload: { lapNumber: 5, carIdx: HERO },
        },
        '555:0',
        NOW,
      );
      expect(race.getSnapshot().field[HERO].pitEntryTime).to.equal(null);
    });

    it(`should report no pit duration when the stop's entry time is unknown ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);
      await proc.onSessionFrame(twoCars({ carIdxOnPitRoad: [false, true] }), null);
      events.publish.resetHistory();

      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 3, sessionTime: 230 }));

      expect(events.publish.firstCall.args[0].payload).to.deep.equal({
        lapNumber: 5,
        carIdx: HERO,
        estimatedPitDuration: null,
      });
      expect(race.getSnapshot().field[HERO]).to.deep.include({
        pitExitTime: 230,
        estimatedPitDuration: null,
      });
    });

    it(`should report no pit exit time or duration when the stop ends without a fresh live frame ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 1, sessionTime: 190 }));
      await proc.onSessionFrame(
        twoCars({ carIdxOnPitRoad: [false, true] }),
        liveFrame({ ts: 2, sessionTime: 200 }),
      );

      await proc.onSessionFrame(twoCars(), null);

      expect(race.getSnapshot().field[HERO]).to.deep.include({
        pitEntryTime: 200,
        pitExitTime: null,
        estimatedPitDuration: null,
      });
    });

    it(`should publish competitor:pit_exit and leave the tyre model alone when another car leaves pit road ${TestTypes.ORCHESTRATION}`, async () => {
      tire.onLapCompletion(90, false, false);
      await proc.onSessionFrame(twoCars(), null);
      await proc.onSessionFrame(twoCars({ carIdxOnPitRoad: [true, false] }), null);

      await proc.onSessionFrame(twoCars({ carIdxTireCompound: [2, 0] }), null);

      expect(publishedTypes()).to.deep.equal(['competitor:pit_entry', 'competitor:pit_exit']);
      expect(tire.getSnapshot()).to.deep.include({ compound: null, lapAge: 1 });
    });

    it(`should name each car's compound from the session's tire compounds ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars({ carIdxTireCompound: [0, 2] }), null, COMPOUNDS);

      const field = race.getSnapshot().field;
      expect([field[0].tireCompound, field[HERO].tireCompound]).to.deep.equal(['Hard', 'Soft']);
    });

    it(`should leave each car's compound null without the session's tire compounds ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars({ carIdxTireCompound: [0, 2] }), null);

      expect(race.getSnapshot().field[HERO].tireCompound).to.equal(null);
    });

    it(`should record a null compound at the pit exit without the session's tire compounds ${TestTypes.ORCHESTRATION}`, async () => {
      tire.onLapCompletion(90, false, false);
      await proc.onSessionFrame(twoCars(), null);
      await proc.onSessionFrame(twoCars({ carIdxOnPitRoad: [false, true] }), null);

      await proc.onSessionFrame(twoCars({ carIdxTireCompound: [0, 2] }), null);

      expect(tire.getSnapshot()).to.deep.include({ compound: null, lapAge: 0 });
    });

    it(`should publish a position change for each car that moved ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);

      await proc.onSessionFrame(twoCars({ carIdxPosition: [2, 1], carIdxF2Time: [30, 0] }), null);

      expect(events.publish.args.map(([event]) => [event.type, event.payload])).to.deep.equal([
        ['competitor:position_change', { carIdx: 0, from: 1, to: 2 }],
        ['hero:position_change', { carIdx: HERO, from: 2, to: 1 }],
      ]);
    });

    it(`should not publish a position change from or to position 0 ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars({ carIdxPosition: [0, 0] }), null);

      await proc.onSessionFrame(twoCars(), null);

      expect(publishedTypes()).to.deep.equal([]);
    });

    it(`should move to Racing and publish session:phase_change on the green flag ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(
        twoCars({ carIdxLapCompleted: [5, 4] }),
        liveFrame({ ts: 1, sessionTime: 200, sessionFlags: SessionFlags.green }),
      );

      expect(race.getSnapshot().session.sessionPhase).to.equal('Racing');
      assert.calledOnceWithExactly(
        events.publish,
        {
          type: 'session:phase_change',
          sessionId: '555:0',
          sessionTime: 200,
          lapNumber: 4,
          lapDistPct: null,
          payload: { from: 'PreSession', to: 'Racing' },
        },
        '555:0',
        NOW,
      );
    });

    it(`should publish a session event with no lap when the player is not in a car ${TestTypes.ORCHESTRATION}`, async () => {
      race.setSession(session({ playerCarIdx: null }));

      await proc.onSessionFrame(
        twoCars(),
        liveFrame({ ts: 1, sessionTime: 200, sessionFlags: SessionFlags.green }),
      );

      expect(events.publish.firstCall.args[0]).to.include({
        type: 'session:phase_change',
        lapNumber: null,
        lapDistPct: null,
      });
    });

    it(`should copy the flags and the laps and time remaining into the session ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(
        twoCars({ sessionLapsRemain: 12, sessionTimeRemain: 1800 }),
        liveFrame({ ts: 1, sessionFlags: SessionFlags.green | SessionFlags.servicible }),
      );

      expect(race.getSnapshot().session).to.deep.include({
        flags: SessionFlags.green | SessionFlags.servicible,
        lapsRemaining: 12,
        timeRemaining: 1800,
      });
    });

    it(`should keep the previous flags when there is no live frame ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 1, sessionFlags: SessionFlags.green }));

      await proc.onSessionFrame(twoCars(), null);

      expect(race.getSnapshot().session.flags).to.equal(SessionFlags.green);
    });

    it(`should publish the yellow flag and enter Caution when a caution comes out while racing ${TestTypes.ORCHESTRATION}`, async () => {
      race.setSession(session({ sessionPhase: 'Racing' }));

      await proc.onSessionFrame(
        twoCars(),
        liveFrame({ ts: 1, sessionFlags: SessionFlags.caution }),
      );

      expect(publishedTypes()).to.deep.equal(['session:phase_change', 'session:flag_yellow']);
      expect(race.getSnapshot().session.sessionPhase).to.equal('Caution');
    });

    it(`should publish the green flag when racing resumes after a caution ${TestTypes.ORCHESTRATION}`, async () => {
      race.setSession(session({ sessionPhase: 'Racing' }));
      await proc.onSessionFrame(
        twoCars(),
        liveFrame({ ts: 1, sessionFlags: SessionFlags.caution }),
      );
      events.publish.resetHistory();

      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 2, sessionFlags: SessionFlags.green }));

      expect(publishedTypes()).to.deep.equal(['session:phase_change', 'session:flag_green']);
    });

    it(`should not publish the green flag at the start of the race ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 1, sessionFlags: SessionFlags.green }));

      expect(publishedTypes()).to.deep.equal(['session:phase_change']);
    });

    it(`should publish the checkered flag and end the race ${TestTypes.ORCHESTRATION}`, async () => {
      race.setSession(session({ sessionPhase: 'Racing' }));

      await proc.onSessionFrame(
        twoCars(),
        liveFrame({ ts: 1, sessionFlags: SessionFlags.checkered }),
      );

      expect(publishedTypes()).to.deep.equal(['session:phase_change', 'session:flag_checkered']);
      expect(race.getSnapshot().session.sessionPhase).to.equal('PostRace');
    });

    it(`should publish a flag only on the frame it appears ${TestTypes.ORCHESTRATION}`, async () => {
      race.setSession(session({ sessionPhase: 'Racing' }));
      await proc.onSessionFrame(
        twoCars(),
        liveFrame({ ts: 1, sessionFlags: SessionFlags.caution }),
      );
      events.publish.resetHistory();

      await proc.onSessionFrame(
        twoCars(),
        liveFrame({ ts: 2, sessionFlags: SessionFlags.caution }),
      );

      expect(publishedTypes()).to.deep.equal([]);
    });

    it(`should build the hero from the player's car, the session frame and the live frame ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(
        twoCars({
          fuelLevel: 30,
          fuelUsePerHour: 40,
          waterTemp: 90,
          oilTemp: 100,
          incidentCount: 4,
          lapDeltaToBestLap: 0.3,
          lapCurrentLapTime: 45,
        }),
        liveFrame({
          ts: 1,
          brake: 0.5,
          throttle: 0.2,
          latAccel: 1,
          longAccel: -2,
          speed: 60,
          gear: 3,
        }),
      );

      expect(race.getSnapshot().hero).to.deep.include({
        carIdx: HERO,
        position: 2,
        fuelLevel: 30,
        fuelUsePerHour: 40,
        brake: 0.5,
        throttle: 0.2,
        latAccel: 1,
        longAccel: -2,
        speed: 60,
        gear: 3,
        waterTemp: 90,
        oilTemp: 100,
        incidentCount: 4,
        lapDeltaToBest: 0.3,
        lapCurrentTime: 45,
      });
    });

    it(`should report each hero value the frames do not carry as null ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);

      expect(race.getSnapshot().hero).to.deep.include({
        fuelLevel: null,
        fuelUsePerHour: null,
        brake: null,
        throttle: null,
        latAccel: null,
        longAccel: null,
        speed: null,
        gear: null,
        waterTemp: null,
        oilTemp: null,
        incidentCount: null,
        lapDeltaToBest: null,
        lapCurrentTime: null,
      });
    });

    it(`should keep the hero's session-rate values when there is no fresh live frame ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars({ fuelLevel: 30, incidentCount: 4 }), null);

      expect(race.getSnapshot().hero).to.deep.include({
        fuelLevel: 30,
        incidentCount: 4,
        speed: null,
        gear: null,
      });
    });

    it(`should leave the hero unset when the player is not in a car ${TestTypes.ORCHESTRATION}`, async () => {
      race.setSession(session({ playerCarIdx: null }));

      await proc.onSessionFrame(twoCars(), null);

      expect(race.getSnapshot().hero).to.equal(null);
    });

    it(`should list a battle in the signals and publish its gap event with no lap or position ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(
        twoCars({ carIdxF2Time: [0, 0.5] }),
        liveFrame({ ts: 1, sessionTime: 200 }),
      );

      expect(race.getSnapshot().signals.activeBattles).to.deep.equal([
        { leadCarIdx: 0, trailCarIdx: HERO },
      ]);
      assert.calledOnceWithExactly(
        events.publish,
        {
          type: 'gap:battle',
          sessionId: '555:0',
          sessionTime: 200,
          lapNumber: null,
          lapDistPct: null,
          payload: { leadCarIdx: 0, trailCarIdx: HERO, gapSeconds: 0.5 },
        },
        '555:0',
        NOW,
      );
    });

    it(`should send every gap model pair in the signals ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars({ carIdxF2Time: [0, 2.5] }), null);

      expect(race.getSnapshot().signals.gaps).to.deep.equal(gap.getEntries());
      expect(race.getSnapshot().signals.gaps).to.have.length(1);
    });

    it(`should give the gap model the session frame's timestamp ${TestTypes.ORCHESTRATION}`, async () => {
      const update = spy(gap, 'update');

      await proc.onSessionFrame(twoCars({ ts: 4242 }), null);

      assert.calledOnceWithExactly(update, match.object, 4242);
    });

    it(`should drop a battle from the signals once another car is between the pair ${TestTypes.ORCHESTRATION}`, async () => {
      const threeCars = (p: Partial<SessionFrame>) =>
        sessionFrame({
          ts: 1,
          carIdxLapCompleted: [5, 5, 5],
          carIdxOnPitRoad: [false, false, false],
          carIdxTireCompound: [0, 0, 0],
          ...p,
        });
      await proc.onSessionFrame(threeCars({ carIdxPosition: [1, 2, 3], carIdxClassPosition: [1, 2, 3], carIdxF2Time: [0, 0.5, 10] }), null);

      await proc.onSessionFrame(
        threeCars({ ts: 2, carIdxPosition: [1, 3, 2], carIdxClassPosition: [1, 3, 2], carIdxF2Time: [0, 0.6, 0.3] }),
        null,
      );

      expect(race.getSnapshot().signals.activeBattles).to.have.deep.members([
        { leadCarIdx: 0, trailCarIdx: 2 },
        { leadCarIdx: 2, trailCarIdx: 1 },
      ]);
    });

    it(`should publish hero:pit_window_open once when the window opens ${TestTypes.ORCHESTRATION}`, async () => {
      for (let i = 0; i < 6; i++) tire.onLapCompletion(90, false, false);
      fuel.onLapCompletion(50, 47.5, 90, false, false);
      fuel.setSessionContext({ lapsRemaining: 10, timeRemaining: null });

      await proc.onSessionFrame(twoCars(), null);
      await proc.onSessionFrame(twoCars(), null);

      expect(events.publish.args.map(([event]) => [event.type, event.payload])).to.deep.equal([
        ['hero:pit_window_open', { lapAge: 6, fuelDeficit: -22.5 }],
      ]);
      expect(race.getSnapshot().signals.pitWindowOpen).to.be.true;
    });

    it(`should keep the pit window closed while the fuel deficit is unknown ${TestTypes.ORCHESTRATION}`, async () => {
      for (let i = 0; i < 6; i++) tire.onLapCompletion(90, false, false);

      await proc.onSessionFrame(twoCars(), null);

      expect(publishedTypes()).to.not.include('hero:pit_window_open');
      expect(race.getSnapshot().signals.pitWindowOpen).to.be.false;
    });

    it(`should publish hero:pace_degradation when the tyre signal turns to watch ${TestTypes.ORCHESTRATION}`, async () => {
      tire.onLapCompletion(90, false, false);
      tire.onLapCompletion(90.5, false, false);

      await proc.onSessionFrame(twoCars(), null);

      const degradation = events.publish.args.find(
        ([event]) => event.type === 'hero:pace_degradation',
      );
      expect(degradation?.[0].payload).to.deep.equal({ signal: 'watch', trend: 0.5 });
    });

    it(`should write the race-state snapshot under the session once per cycle ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);

      assert.calledOnceWithExactly(events.writeRaceState, '555:0', race.getSnapshot());
    });

    it(`should write the snapshot after publishing the cycle's events ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), liveFrame({ ts: 1, sessionFlags: SessionFlags.green }));

      assert.callOrder(events.publish, events.writeRaceState);
    });

    it(`should reject when publishing an event fails ${TestTypes.ORCHESTRATION}`, async () => {
      events.publish.rejects(new Error('Connection is closed.'));

      const err = await proc
        .onSessionFrame(twoCars(), liveFrame({ ts: 1, sessionFlags: SessionFlags.green }))
        .catch((e: Error) => e);

      expect(err).to.be.instanceOf(Error).with.property('message', 'Connection is closed.');
      assert.notCalled(events.writeRaceState);
    });

    it(`should treat the next frame as a new baseline after reset ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars(), null);

      proc.reset();
      await proc.onSessionFrame(twoCars({ carIdxOnPitRoad: [true, true] }), null);

      expect(publishedTypes()).to.deep.equal([]);
    });
  });

  describe('car status', () => {
    let tracker: SinonStubbedInstance<CarStatusTracker>;
    let proc: SessionProcessor;

    beforeEach(() => {
      useFakeTimers({ now: NOW, toFake: ['Date'] });
      tracker = createStubInstance(CarStatusTracker);
      tracker.update.returns('racing');
      proc = new SessionProcessor(race, events, new FuelModelEngine(), new TireModelEngine(), new GapModelEngine(), undefined, tracker);
      race.setSession(session({ trackLengthMeters: 4_000, sessionPhase: 'Racing' }));
    });

    /** Both cars on track in a fresh live frame, so the status can be worked out. */
    const onTrack = (p: Partial<LiveFrame> = {}) =>
      liveFrame({ ts: 1, carIdxTrackSurface: [3, 3], carIdxLapDistPct: [0.2, 0.4], ...p });

    function statusEvents() {
      return events.publish.args
        .map(([event]) => event)
        .filter((e) => e.type === 'competitor:status_change' || e.type === 'hero:status_change')
        .map((e) => ({ type: e.type, payload: e.payload }));
    }

    it(`should give the tracker each car's position, surface, pit road and lap times with the session ${TestTypes.ORCHESTRATION}`, async () => {
      await proc.onSessionFrame(twoCars({ ts: 42, carIdxLastLapTime: [101, 102] }), onTrack());

      assert.calledWithExactly(
        tracker.update,
        0,
        match({ lapDistPct: 0.2, trackSurface: 3, onPitRoad: false, lastLapTime: 101 }),
        { trackLengthMeters: 4_000, phase: 'Racing' },
        42,
      );
    });

    it(`should put the tracker's status on the car ${TestTypes.ORCHESTRATION}`, async () => {
      tracker.update.withArgs(0).returns('stopped');

      await proc.onSessionFrame(twoCars(), onTrack());

      expect(race.getSnapshot().field[0].status).to.equal('stopped');
    });

    it(`should publish competitor:status_change when another car gets into trouble ${TestTypes.ORCHESTRATION}`, async () => {
      tracker.update.withArgs(0).returns('stopped');

      await proc.onSessionFrame(twoCars(), onTrack());

      expect(statusEvents()).to.deep.equal([
        { type: 'competitor:status_change', payload: { carIdx: 0, from: 'racing', to: 'stopped' } },
      ]);
    });

    it(`should publish hero:status_change when the player's car gets into trouble ${TestTypes.ORCHESTRATION}`, async () => {
      tracker.update.withArgs(HERO).returns('off_track');

      await proc.onSessionFrame(twoCars(), onTrack());

      expect(statusEvents()).to.deep.equal([
        { type: 'hero:status_change', payload: { carIdx: HERO, from: 'racing', to: 'off_track' } },
      ]);
    });

    it(`should publish when a car leaves trouble ${TestTypes.ORCHESTRATION}`, async () => {
      tracker.update.withArgs(0).returns('towing');
      await proc.onSessionFrame(twoCars(), onTrack());
      events.publish.resetHistory();
      tracker.update.withArgs(0).returns('racing');

      await proc.onSessionFrame(twoCars({ ts: 2 }), onTrack({ ts: 2 }));

      expect(statusEvents()).to.deep.equal([
        { type: 'competitor:status_change', payload: { carIdx: 0, from: 'towing', to: 'racing' } },
      ]);
    });

    it(`should publish when trouble changes to another kind of trouble ${TestTypes.ORCHESTRATION}`, async () => {
      tracker.update.withArgs(0).returns('slow');
      await proc.onSessionFrame(twoCars(), onTrack());
      events.publish.resetHistory();
      tracker.update.withArgs(0).returns('stopped');

      await proc.onSessionFrame(twoCars({ ts: 2 }), onTrack({ ts: 2 }));

      expect(statusEvents()).to.have.length(1);
    });

    it(`should publish nothing for moves between racing, the pits and out ${TestTypes.ORCHESTRATION}`, async () => {
      tracker.update.withArgs(0).returns('pit');
      await proc.onSessionFrame(twoCars(), onTrack());
      tracker.update.withArgs(0).returns('out');
      await proc.onSessionFrame(twoCars({ ts: 2 }), onTrack({ ts: 2 }));
      tracker.update.withArgs(0).returns('racing');
      await proc.onSessionFrame(twoCars({ ts: 3 }), onTrack({ ts: 3 }));

      expect(statusEvents()).to.deep.equal([]);
    });

    it(`should keep the last status and not ask the tracker without a fresh live frame ${TestTypes.ORCHESTRATION}`, async () => {
      tracker.update.withArgs(0).returns('stopped');
      await proc.onSessionFrame(twoCars(), onTrack());
      tracker.update.resetHistory();

      await proc.onSessionFrame(twoCars({ ts: 2 }), null);

      assert.notCalled(tracker.update);
      expect(race.getSnapshot().field[0].status).to.equal('stopped');
    });

    it(`should reset the tracker with the session ${TestTypes.ORCHESTRATION}`, () => {
      proc.reset();

      assert.calledOnce(tracker.reset);
    });
  });

  describe('derivePhase', () => {
    const cases: Array<[SessionPhase, string, number, SessionPhase]> = [
      ['PreSession', 'startReady', SessionFlags.startReady, 'Formation'],
      ['PreSession', 'startGo', SessionFlags.startGo, 'Formation'],
      ['PreSession', 'green', SessionFlags.green, 'Racing'],
      ['PreSession', 'startGo and green', SessionFlags.startGo | SessionFlags.green, 'Formation'],
      ['PreSession', 'no flags', 0, 'PreSession'],
      ['Formation', 'green', SessionFlags.green, 'Racing'],
      ['Formation', 'caution', SessionFlags.caution, 'Formation'],
      ['Racing', 'checkered', SessionFlags.checkered, 'PostRace'],
      ['Racing', 'caution', SessionFlags.caution, 'Caution'],
      ['Racing', 'cautionWaving', SessionFlags.cautionWaving, 'Caution'],
      [
        'Racing',
        'checkered and caution',
        SessionFlags.checkered | SessionFlags.caution,
        'PostRace',
      ],
      ['Racing', 'yellow only', SessionFlags.yellow, 'Racing'],
      ['Caution', 'green', SessionFlags.green, 'Racing'],
      ['Caution', 'checkered', SessionFlags.checkered, 'PostRace'],
      ['Caution', 'caution', SessionFlags.caution, 'Caution'],
      ['PostRace', 'green', SessionFlags.green, 'PostRace'],
    ];

    for (const [from, label, flags, to] of cases) {
      it(`should go from ${from} to ${to} on ${label} ${TestTypes.UNIT}`, () => {
        expect(derivePhase(from, flags)).to.equal(to);
      });
    }
  });
});
