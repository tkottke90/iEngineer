import { expect } from 'chai';
import type { LapRecord, LiveFrame, PitStopRecord, SessionFrame } from '@iracing-engineer/types';
import { SessionFlags } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  liveFrame,
  sessionFrame,
  simulate,
  type LapSpec,
} from '../../test/helpers/strategy-sim.js';
import { StrategyEngine, type StrategyOptions } from './strategy-engine.js';

const green = (n: number, lapTime = 90, burn = 2.5): LapSpec[] =>
  Array.from({ length: n }, () => ({ lapTime, burn }));

/** Disables a gap check, so hand-driven tests can space frames by whole laps. */
const GAP_OFF = Number.MAX_SAFE_INTEGER;

/** One session frame, then one live frame, at `ts` (session time follows the clock). */
function tick(
  engine: StrategyEngine,
  ts: number,
  live: Partial<LiveFrame>,
  session: Partial<SessionFrame> = {},
): void {
  engine.onSession(sessionFrame({ ts, ...session }), ts);
  engine.onLive(liveFrame({ ts, sessionTime: ts / 1000, ...live }), ts);
}

/**
 * Joins mid-lap at 50 L, then crosses into lap 2 at ts 1000 with 49.5 L, so
 * laps[0] is the partial lead-in and lap 2 is open from session time 1 s.
 */
function startLap(engine: StrategyEngine, boundary: Partial<LiveFrame> = {}): void {
  tick(engine, 0, { lapCompleted: 0 }, { fuelLevel: 50 });
  tick(engine, 1000, { lapCompleted: 1, ...boundary }, { fuelLevel: 49.5 });
}

describe('StrategyEngine', () => {
  let laps: LapRecord[];
  let stops: PitStopRecord[];
  let engine: StrategyEngine;

  const build = (opts: StrategyOptions = {}): StrategyEngine => {
    const e = new StrategyEngine(opts, {
      onLap: (l) => laps.push(l),
      onPitStop: (s) => stops.push(s),
    });
    e.startSession('123:0');
    return e;
  };

  beforeEach(() => {
    laps = [];
    stops = [];
    engine = build();
  });

  describe('steady green laps', () => {
    beforeEach(() => {
      simulate(engine, green(5), { startFuel: 60, lapsRemain: (lc) => 30 - lc });
    });

    it(`should close the joined-mid-lap lead-in as a partial lap invalid for fuel ${TestTypes.UNIT}`, () => {
      // The lead-in (joined mid-lap) closes as a partial lap, then 5 full laps.
      expect(laps).to.have.length(6);
      expect(laps[0].exclusions).to.include('partial');
      expect(laps[0].validForFuel).to.equal(false);
    });

    it(`should record five fuel-valid laps of about 2.5 L and 90 s ${TestTypes.UNIT}`, () => {
      const valid = laps.filter((l) => l.validForFuel);
      const fuel = valid.map((l) => l.fuelUsed!);
      const times = valid.map((l) => l.lapTime!);
      expect(valid).to.have.length(5);
      expect(Math.min(...fuel)).to.be.closeTo(2.5, 0.05);
      expect(Math.max(...fuel)).to.be.closeTo(2.5, 0.05);
      expect(Math.min(...times)).to.be.closeTo(90, 0.15);
      expect(Math.max(...times)).to.be.closeTo(90, 0.15);
    });

    it(`should report 2.5 L per lap with high confidence in the snapshot ${TestTypes.UNIT}`, () => {
      const snap = engine.snapshot();
      expect(snap.fuel.perLapAverage!).to.be.closeTo(2.5, 0.05);
      expect(snap.fuel.confidence).to.equal('high');
    });

    it(`should report a 90 s average and a flat trend in the snapshot ${TestTypes.UNIT}`, () => {
      const snap = engine.snapshot();
      expect(snap.lapStats.average!).to.be.closeTo(90, 0.15);
      expect(snap.lapStats.trendPerLap!).to.be.closeTo(0, 0.05);
    });
  });

  describe('lap records', () => {
    beforeEach(() => {
      engine = build({ liveGapMs: GAP_OFF, sessionGapMs: GAP_OFF });
    });

    it(`should record a clean lap as valid for fuel and pace with no exclusions ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.deep.equal({
        sessionKey: '123:0',
        lap: 2,
        lapTime: 90,
        fuelStart: 49.5,
        fuelEnd: 47,
        fuelUsed: 2.5,
        validForFuel: true,
        validForPace: true,
        exclusions: [],
        completedAt: 91000,
      });
    });

    it(`should mark the lap partial when the lap counter skips a lap ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 91000, { lapCompleted: 3 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ lap: 3, validForFuel: false, validForPace: false });
      expect(laps[1].exclusions).to.deep.equal(['partial']);
    });

    it(`should record no lap when the lap counter goes backwards ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 50000, { lapCompleted: 0 }, { fuelLevel: 48 });
      expect(laps).to.have.length(1);
    });

    it(`should mark the lap after a lap counter reset as partial ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 50000, { lapCompleted: 0 }, { fuelLevel: 48 });
      tick(engine, 140000, { lapCompleted: 1 }, { fuelLevel: 45.5 });
      expect(laps[1].lap).to.equal(1);
      expect(laps[1].exclusions).to.deep.equal(['partial']);
    });

    it(`should mark the lap an out lap when it starts on pit road ${TestTypes.UNIT}`, () => {
      startLap(engine, { onPitRoad: true });
      tick(engine, 5000, { lapCompleted: 1, onPitRoad: false }, { fuelLevel: 49.4 });
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ validForFuel: false, validForPace: false });
      expect(laps[1].exclusions).to.deep.equal(['out_lap']);
    });

    it(`should mark the lap an in lap when it ends on pit road ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 91000, { lapCompleted: 2, onPitRoad: true }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ validForFuel: false, validForPace: false });
      expect(laps[1].exclusions).to.include('in_lap');
    });

    it(`should exclude a lap that passes through pit road mid-lap ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 30000, { lapCompleted: 1, onPitRoad: true }, { fuelLevel: 48.5 });
      tick(engine, 40000, { lapCompleted: 1, onPitRoad: false }, { fuelLevel: 48 });
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ validForFuel: false, validForPace: false });
      expect(laps[1].exclusions).to.deep.equal(['pit_road']);
    });

    it(`should drop fuel use but keep pace when fuel rises mid-lap above the refuel threshold ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 30000, { lapCompleted: 1 }, { fuelLevel: 49.6 });
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ fuelUsed: null, validForFuel: false, validForPace: true });
      expect(laps[1].exclusions).to.deep.equal(['refuel']);
    });

    it(`should not count a fuel rise below the refuel threshold as a refuel ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 30000, { lapCompleted: 1 }, { fuelLevel: 49.54 });
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ fuelUsed: 2.5, validForFuel: true });
      expect(laps[1].exclusions).to.deep.equal([]);
    });

    it(`should exclude a lap run under a caution flag ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(
        engine,
        30000,
        { lapCompleted: 1, sessionFlags: SessionFlags.caution },
        { fuelLevel: 48.5 },
      );
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ validForFuel: false, validForPace: false });
      expect(laps[1].exclusions).to.deep.equal(['caution']);
    });

    it(`should exclude a lap run under a waving caution flag ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(
        engine,
        30000,
        { lapCompleted: 1, sessionFlags: SessionFlags.cautionWaving },
        { fuelLevel: 48.5 },
      );
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1].exclusions).to.deep.equal(['caution']);
    });

    it(`should mark the lap missing data when there was no fuel sample at its start ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 0 }, { fuelLevel: null });
      tick(engine, 1000, { lapCompleted: 1 }, { fuelLevel: null });
      tick(engine, 2000, { lapCompleted: 1 }, { fuelLevel: 49.5 });
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ fuelStart: 49.5, validForFuel: false, validForPace: false });
      expect(laps[1].exclusions).to.deep.equal(['missing_data']);
    });

    it(`should record a null lap time and missing data when session time is unknown at the start ${TestTypes.UNIT}`, () => {
      startLap(engine, { sessionTime: null });
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1]).to.include({ lapTime: null, validForFuel: false, validForPace: false });
      expect(laps[1].exclusions).to.deep.equal(['missing_data']);
    });

    it(`should record null fuel use and missing data when fuel did not fall over the lap ${TestTypes.UNIT}`, () => {
      startLap(engine);
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 49.5 });
      expect(laps[1]).to.include({ fuelUsed: null, validForFuel: false });
      expect(laps[1].exclusions).to.deep.equal(['missing_data']);
    });

    it(`should mark the lap missing data when the session stream has a gap ${TestTypes.UNIT}`, () => {
      engine = build({ liveGapMs: GAP_OFF, sessionGapMs: 2000 });
      startLap(engine);
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1].exclusions).to.deep.equal(['missing_data']);
    });

    it(`should mark the lap missing data when the live stream has a gap ${TestTypes.UNIT}`, () => {
      engine = build({ liveGapMs: 1000, sessionGapMs: GAP_OFF });
      startLap(engine);
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps[1].exclusions).to.deep.equal(['missing_data']);
    });
  });

  it(`should report none-confidence and list missing inputs before any valid lap ${TestTypes.UNIT}`, () => {
    const snap = engine.snapshot();
    expect(snap.fuel.confidence).to.equal('none');
    expect(snap.pit.recommendation.fuelNeeded).to.equal(null);
    expect(snap.pit.recommendation.missing).to.include('fuel level');
    expect(snap.pit.recommendation.missing.join(' ')).to.contain('fuel per lap');
  });

  describe('a pit stop with a refuel', () => {
    beforeEach(() => {
      simulate(
        engine,
        [
          ...green(3),
          { lapTime: 100, burn: 2.5, pitAtEnd: true, refuelTo: 80 },
          { lapTime: 95, burn: 2.5, pitAtStart: true },
          ...green(3),
        ],
        { startFuel: 40, lapsRemain: (lc) => 40 - lc },
      );
    });

    it(`should exclude the in lap from fuel and mark it refuelled ${TestTypes.UNIT}`, () => {
      const inLap = laps.find((l) => l.exclusions.includes('in_lap'))!;
      expect(inLap.validForFuel).to.equal(false);
      expect(inLap.exclusions).to.include('refuel');
    });

    it(`should exclude the out lap from fuel ${TestTypes.UNIT}`, () => {
      const outLap = laps.find((l) => l.exclusions.includes('out_lap'))!;
      expect(outLap.validForFuel).to.equal(false);
    });

    it(`should keep every fuel-valid lap at a clean 2.5 L ${TestTypes.UNIT}`, () => {
      // Every fuel-valid lap is a clean 2.5 L — no negative or inflated burn.
      const fuel = laps.filter((x) => x.validForFuel).map((l) => l.fuelUsed!);
      expect(Math.min(...fuel)).to.be.closeTo(2.5, 0.05);
      expect(Math.max(...fuel)).to.be.closeTo(2.5, 0.05);
    });

    it(`should record one serviced stop that added more than 40 L ${TestTypes.UNIT}`, () => {
      expect(stops).to.have.length(1);
      expect(stops[0].serviced).to.equal(true);
      expect(stops[0].fuelAdded!).to.be.greaterThan(40);
    });

    it(`should report the stop as the last stop in the snapshot ${TestTypes.UNIT}`, () => {
      expect(engine.snapshot().pit.lastStop).to.deep.equal(stops[0]);
    });
  });

  describe('the repair time when the driver leaves the car', () => {
    // The in-car gate: no player OnPitRoad, no pit flags, no repair time; the car's own entry in the field arrays stays.
    const lean = { onPitRoad: null, inPitStall: null, pitstopActive: null, isOnTrack: false };
    const away = { pitRepairLeft: null, pitOptRepairLeft: null, carIdxOnPitRoad: [true] };
    const here = { pitRepairLeft: 100, pitOptRepairLeft: 20, carIdxOnPitRoad: [true] };

    beforeEach(() => {
      engine = build({ carIdx: 0, liveGapMs: GAP_OFF });
      tick(engine, 0, { lapCompleted: 3 }, { fuelLevel: 20, carIdxOnPitRoad: [false] });
      tick(engine, 1000, { lapCompleted: 3, onPitRoad: true }, { fuelLevel: 20, ...here });
    });

    it(`should keep the stop open on a frame that cannot say whether the car is on pit road ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      tick(engine, 3000, { lapCompleted: 3, ...lean }, { ...away });
      expect(stops).to.deep.equal([]);
      expect(engine.openPit()).to.deep.equal({ enteredAt: 1000, repairLeft: 100 });
      tick(engine, 9000, { lapCompleted: 3, onPitRoad: false }, { carIdxOnPitRoad: [false] });
      expect(stops).to.have.length(1);
      expect(stops[0]).to.include({ enteredAt: 1000, exitedAt: 9000, repairLeftAtEntry: 100 });
    });

    it(`should end the stop when the field array says the car left, with the player's own flag missing ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      tick(engine, 9000, { lapCompleted: 3, ...lean }, { ...away, carIdxOnPitRoad: [false] });
      expect(stops).to.have.length(1);
    });

    it(`should hold nothing while the game reports the repair time ${TestTypes.UNIT}`, () => {
      expect(engine.reportingRepair(1000)).to.equal(true);
      expect(engine.heldRepair(1000)).to.equal(null);
      expect(engine.snapshot(1000).pit.heldRepair).to.equal(null);
    });

    it(`should count the last reading down once the game stops reporting it ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      expect(engine.reportingRepair(2000)).to.equal(false);
      expect(engine.heldRepair(1000 + 31_000)).to.deep.equal({
        leftS: 69,
        optLeftS: 20,
        seenLeftS: 100,
        seenOptLeftS: 20,
        seenAt: 1000,
      });
      // The required repair first, then the optional one.
      expect(engine.heldRepair(1000 + 110_000)).to.include({ leftS: 0, optLeftS: 10 });
      expect(engine.snapshot(1000 + 31_000).pit.heldRepair?.leftS).to.equal(69);
    });

    it(`should leave the live reading null, never 0, while the driver is out ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      const { service } = engine.snapshot(2000).pit;
      expect(service.repairLeft).to.equal(null);
      expect(service.optRepairLeft).to.equal(null);
    });

    it(`should drop it when the game reports the repair done while it can see the car ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      tick(
        engine,
        3000,
        { lapCompleted: 3, onPitRoad: true },
        {
          pitRepairLeft: 0,
          pitOptRepairLeft: 0,
          carIdxOnPitRoad: [true],
        },
      );
      tick(engine, 4000, { lapCompleted: 3, ...lean }, { ...away });
      expect(engine.heldRepair(4000)).to.equal(null);
    });

    it(`should keep it while only the optional repair is left ${TestTypes.UNIT}`, () => {
      tick(
        engine,
        3000,
        { lapCompleted: 3, onPitRoad: true },
        {
          pitRepairLeft: 0,
          pitOptRepairLeft: 12,
          carIdxOnPitRoad: [true],
        },
      );
      tick(engine, 4000, { lapCompleted: 3, ...lean }, { ...away });
      expect(engine.heldRepair(4000)).to.include({
        leftS: 0,
        optLeftS: 11,
        seenAt: 3000,
        seenOptLeftS: 12,
      });
    });

    it(`should refresh it from a later reading ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      tick(
        engine,
        40_000,
        { lapCompleted: 3, onPitRoad: true },
        {
          pitRepairLeft: 63,
          pitOptRepairLeft: 20,
          carIdxOnPitRoad: [true],
        },
      );
      tick(engine, 41_000, { lapCompleted: 3, ...lean }, { ...away });
      expect(engine.heldRepair(41_000)).to.include({ seenLeftS: 63, seenAt: 40_000 });
    });

    it(`should drop it when the car leaves pit road ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      tick(engine, 9000, { lapCompleted: 3, ...lean }, { ...away, carIdxOnPitRoad: [false] });
      expect(engine.heldRepair(9000)).to.equal(null);
    });

    it(`should drop it when a new session starts ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      engine.startSession('123:1');
      expect(engine.heldRepair(2500)).to.equal(null);
    });

    it(`should show the estimate when the client goes quiet altogether ${TestTypes.UNIT}`, () => {
      // The last frame had the repair time and no frame has come since: its reading is not live any more.
      expect(engine.reportingRepair(1000 + 5000)).to.equal(false);
      expect(engine.heldRepair(1000 + 5000)).to.include({ leftS: 95, seenAt: 1000 });
    });

    it(`should clear it by hand, give back what it was, and bring it back on the next reading ${TestTypes.UNIT}`, () => {
      tick(engine, 2000, { lapCompleted: 3, ...lean }, { ...away });
      expect(engine.clearHeldRepair(21_000)).to.include({ leftS: 80, optLeftS: 20 });
      expect(engine.heldRepair(21_000)).to.equal(null);
      expect(engine.clearHeldRepair(21_500)).to.equal(null);
      tick(engine, 30_000, { lapCompleted: 3, onPitRoad: true }, here);
      tick(engine, 31_000, { lapCompleted: 3, ...lean }, { ...away });
      expect(engine.heldRepair(31_000)).to.include({ seenAt: 30_000 });
    });
  });

  describe('pit stop records', () => {
    beforeEach(() => {
      engine = build({ liveGapMs: GAP_OFF, sessionGapMs: GAP_OFF });
    });

    it(`should record entry, exit, duration, fuel and repairs for a serviced stop ${TestTypes.UNIT}`, () => {
      const repairs = { pitRepairLeft: 12, pitOptRepairLeft: 30 };
      tick(engine, 0, { lapCompleted: 3 }, { fuelLevel: 20, ...repairs });
      tick(engine, 1000, { lapCompleted: 3, onPitRoad: true }, { fuelLevel: 20, ...repairs });
      tick(
        engine,
        20000,
        { lapCompleted: 3, onPitRoad: true, inPitStall: true },
        { fuelLevel: 50 },
      );
      tick(engine, 41000, { lapCompleted: 3, onPitRoad: false }, { fuelLevel: 50 });
      expect(stops).to.deep.equal([
        {
          sessionKey: '123:0',
          lap: 3,
          enteredAt: 1000,
          exitedAt: 41000,
          durationS: 40,
          fuelBefore: 20,
          fuelAfter: 50,
          fuelAdded: 30,
          serviced: true,
          repairLeftAtEntry: 12,
          optRepairLeftAtEntry: 30,
        },
      ]);
    });

    it(`should keep the most repair time the game showed during the stop, when the entry's frame lags ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 3 }, { pitRepairLeft: 0 });
      // The session frame read at the entry still says 0; the game's repair time arrives on the next one.
      tick(engine, 1000, { lapCompleted: 3, onPitRoad: true }, { pitRepairLeft: 0 });
      tick(
        engine,
        1500,
        { lapCompleted: 3, onPitRoad: true, inPitStall: true },
        { pitRepairLeft: 60, pitOptRepairLeft: 20 },
      );
      expect(engine.openPit()).to.deep.equal({ enteredAt: 1000, repairLeft: 60 });
      tick(
        engine,
        30000,
        { lapCompleted: 3, onPitRoad: true, inPitStall: true },
        { pitRepairLeft: 31 },
      );
      expect(engine.openPit()?.repairLeft).to.equal(60);
      tick(engine, 61000, { lapCompleted: 3, onPitRoad: false }, { pitRepairLeft: 0 });

      expect(stops[0]).to.include({ repairLeftAtEntry: 60, optRepairLeftAtEntry: 20 });
      expect(engine.openPit()).to.equal(null);
      expect(engine.lastPitStop()).to.equal(stops[0]);
    });

    it(`should take the stop's lap from the session frame when the live frame has no lap counter ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: null, playerCarIdx: 0 }, { carIdxLapCompleted: [7] });
      tick(
        engine,
        1000,
        { lapCompleted: null, playerCarIdx: 0, onPitRoad: true },
        { carIdxLapCompleted: [7] },
      );
      tick(
        engine,
        41000,
        { lapCompleted: null, playerCarIdx: 0, onPitRoad: false },
        { carIdxLapCompleted: [7] },
      );

      expect(stops).to.have.length(1);
      expect(stops[0].lap).to.equal(7);
    });

    it(`should fall back to the last lap counter when the session frame is more than 2000 ms old ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 3, playerCarIdx: 0 }, { carIdxLapCompleted: [7] });

      engine.onLive(
        liveFrame({ ts: 2001, lapCompleted: null, playerCarIdx: 0, onPitRoad: true }),
        2001,
      );
      engine.onLive(
        liveFrame({ ts: 41000, lapCompleted: null, playerCarIdx: 0, onPitRoad: false }),
        41000,
      );

      expect(stops[0].lap).to.equal(3);
    });

    it(`should fall back to the last lap counter when the session frame has the player off the world ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 3, playerCarIdx: 0 }, { carIdxLapCompleted: [-1] });
      tick(
        engine,
        1000,
        { lapCompleted: null, playerCarIdx: 0, onPitRoad: true },
        { carIdxLapCompleted: [-1] },
      );
      tick(
        engine,
        41000,
        { lapCompleted: null, playerCarIdx: 0, onPitRoad: false },
        { carIdxLapCompleted: [-1] },
      );

      expect(stops[0].lap).to.equal(3);
    });

    it(`should record no stop when no source gives a lap ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: null, playerCarIdx: 0 });
      tick(engine, 1000, { lapCompleted: null, playerCarIdx: 0, onPitRoad: true });
      tick(engine, 41000, { lapCompleted: null, playerCarIdx: 0, onPitRoad: false });

      expect(stops).to.deep.equal([]);
      expect(engine.snapshot(41000).pit.lastStop).to.equal(null);
    });

    it(`should record zero fuel added when the level did not rise ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 3 }, { fuelLevel: 20 });
      tick(engine, 1000, { lapCompleted: 3, onPitRoad: true }, { fuelLevel: 20 });
      tick(engine, 41000, { lapCompleted: 3, onPitRoad: false }, { fuelLevel: 20 });
      expect(stops[0].fuelAdded).to.equal(0);
    });

    it(`should record null fuel added when the fuel level is unknown ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 3 }, { fuelLevel: null });
      tick(engine, 1000, { lapCompleted: 3, onPitRoad: true }, { fuelLevel: null });
      tick(engine, 41000, { lapCompleted: 3, onPitRoad: false }, { fuelLevel: null });
      expect(stops[0]).to.include({ fuelBefore: null, fuelAfter: null, fuelAdded: null });
    });

    it(`should record a drive-through as not serviced ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 3 }, { fuelLevel: 20 });
      tick(engine, 1000, { lapCompleted: 3, onPitRoad: true }, { fuelLevel: 20 });
      tick(engine, 41000, { lapCompleted: 3, onPitRoad: false }, { fuelLevel: 20 });
      expect(stops[0].serviced).to.equal(false);
    });

    it(`should record the stop as serviced when a pit stop is active ${TestTypes.UNIT}`, () => {
      tick(engine, 0, { lapCompleted: 3 }, { fuelLevel: 20 });
      tick(engine, 1000, { lapCompleted: 3, onPitRoad: true }, { fuelLevel: 20 });
      tick(
        engine,
        20000,
        { lapCompleted: 3, onPitRoad: true, pitstopActive: true },
        { fuelLevel: 20 },
      );
      tick(engine, 41000, { lapCompleted: 3, onPitRoad: false }, { fuelLevel: 20 });
      expect(stops[0].serviced).to.equal(true);
    });

    it(`should record no stop when the live stream has a gap during the stop ${TestTypes.UNIT}`, () => {
      engine = build({ liveGapMs: 1000, sessionGapMs: GAP_OFF });
      tick(engine, 0, { lapCompleted: 3 }, { fuelLevel: 20 });
      tick(engine, 500, { lapCompleted: 3, onPitRoad: true }, { fuelLevel: 20 });
      tick(engine, 5000, { lapCompleted: 3, onPitRoad: false }, { fuelLevel: 50 });
      expect(stops).to.have.length(0);
    });
  });

  describe('caution laps and data gaps', () => {
    beforeEach(() => {
      simulate(
        engine,
        [
          ...green(2),
          { lapTime: 120, burn: 1.2, caution: true },
          { lapTime: 90, burn: 2.5, gapSeconds: 3 },
          ...green(2),
        ],
        { startFuel: 60 },
      );
    });

    it(`should exclude the caution lap from fuel and pace ${TestTypes.UNIT}`, () => {
      const caution = laps.find((l) => l.exclusions.includes('caution'))!;
      expect(caution.validForFuel).to.equal(false);
      expect(caution.validForPace).to.equal(false);
    });

    it(`should exclude the lap with a live gap from fuel ${TestTypes.UNIT}`, () => {
      const gap = laps.find((l) => l.exclusions.includes('missing_data'))!;
      expect(gap.validForFuel).to.equal(false);
    });

    it(`should keep the fuel average at 2.5 L per lap ${TestTypes.UNIT}`, () => {
      expect(engine.snapshot().fuel.perLapAverage!).to.be.closeTo(2.5, 0.05);
    });
  });

  it(`should record no lap from gated frames that lack the car fields ${TestTypes.UNIT}`, () => {
    // A closed in-car gate sends frames without LapCompleted or OnPitRoad.
    Array.from({ length: 100 }, (_, i) => 1000 + i * 16).forEach((ts) =>
      engine.onLive(liveFrame({ ts, lapCompleted: null, onPitRoad: null, speed: null }), ts),
    );
    expect(laps).to.have.length(0);
    expect(stops).to.have.length(0);
  });

  describe('a slow outlier lap', () => {
    beforeEach(() => {
      simulate(engine, [...green(4), { lapTime: 110, burn: 2.5 }, ...green(1)], { startFuel: 60 });
    });

    it(`should flag the slow lap as an outlier for pace but keep its fuel ${TestTypes.UNIT}`, () => {
      const slow = laps.find((l) => l.lapTime! > 105)!;
      expect(slow.exclusions).to.include('outlier');
      expect(slow.validForPace).to.equal(false);
      expect(slow.validForFuel).to.equal(true);
    });

    it(`should leave the outlier out of the average lap time ${TestTypes.UNIT}`, () => {
      expect(engine.snapshot().lapStats.average!).to.be.closeTo(90, 0.15);
    });
  });

  it(`should not flag a slow lap as an outlier before three pace-valid laps ${TestTypes.UNIT}`, () => {
    simulate(engine, [...green(2), { lapTime: 110, burn: 2.5 }], { startFuel: 60 });
    const slow = laps.find((l) => l.lapTime! > 105)!;
    expect(slow.exclusions).to.deep.equal([]);
    expect(slow.validForPace).to.equal(true);
  });

  describe('fuel recommendation for a laps race', () => {
    beforeEach(() => {
      engine.setTankCapacity(60, 1);
      simulate(engine, green(6), { startFuel: 50, lapsRemain: (lc) => 30 - lc });
    });

    it(`should recommend the fuel needed to finish when the tank can hold it ${TestTypes.UNIT}`, () => {
      const snap = engine.snapshot();
      const rec = snap.pit.recommendation;
      // 30 − 7 = 23 laps left; needed = 2.5 × 23.5 = 58.75; level ≈ 35
      expect(snap.fuel.raceLapsRemaining).to.equal(23);
      expect(rec.fuelNeeded!).to.be.closeTo(58.75, 0.3);
      expect(rec.canFinishWithoutStop).to.equal(false);
      expect(rec.suggestedAdd!).to.be.closeTo(58.75 - snap.fuel.level!, 0.3);
      expect(rec.needsAdditionalStops).to.equal(false);
      expect(rec.missing).to.deep.equal([]);
    });

    it(`should cap the suggested fuel by tank capacity and ask for another stop ${TestTypes.UNIT}`, () => {
      const level = engine.snapshot().fuel.level!;
      engine.setTankCapacity(40, 1);
      const capped = engine.snapshot().pit.recommendation;
      expect(capped.needsAdditionalStops).to.equal(true);
      expect(capped.suggestedAdd!).to.be.closeTo(40 - level, 0.01);
    });
  });

  it(`should recommend no fuel when the current load reaches the finish ${TestTypes.UNIT}`, () => {
    engine.setTankCapacity(60, 1);
    // Ends on 47.5 L with 10 − 6 = 4 laps left: needs 2.5 × 4.5 = 11.25 L.
    simulate(engine, green(5), { startFuel: 60, lapsRemain: (lc) => 10 - lc });
    const rec = engine.snapshot().pit.recommendation;
    expect(rec.canFinishWithoutStop).to.equal(true);
    expect(rec.suggestedAdd).to.equal(0);
    expect(rec.marginLaps!).to.be.closeTo(15, 0.05);
  });

  it(`should estimate laps for a timed race from average lap time ${TestTypes.UNIT}`, () => {
    const start = 100;
    simulate(engine, green(4), { startFuel: 60, timeRemain: (t) => 1800 - (t - start) });
    const snap = engine.snapshot();
    expect(snap.fuel.raceLapsEstimated).to.equal(true);
    // ≈ (1800 − 361) / 90 → 16 laps (ceil)
    expect(snap.fuel.raceLapsRemaining).to.equal(16);
    expect(snap.pit.recommendation.assumptions.join(' ')).to.contain(
      'estimated from time remaining',
    );
    expect(snap.pit.recommendation.missing).to.include(
      'tank capacity (suggested fuel is not capped)',
    );
  });

  it(`should list laps or time remaining as missing when the session gives neither ${TestTypes.UNIT}`, () => {
    simulate(engine, green(2), { startFuel: 60 });
    expect(engine.snapshot().pit.recommendation.missing).to.deep.equal(['laps or time remaining']);
  });

  it(`should list the average lap time as missing in a timed race before any pace lap ${TestTypes.UNIT}`, () => {
    engine.onSession(sessionFrame({ ts: 1000, fuelLevel: 40, sessionTimeRemain: 600 }), 1000);
    expect(engine.snapshot().pit.recommendation.missing).to.include(
      'average lap time (needs a completed green-flag lap)',
    );
  });

  describe('session lifecycle', () => {
    it(`should drop the laps when the session ends ${TestTypes.UNIT}`, () => {
      simulate(engine, green(3), { startFuel: 60 });
      expect(engine.snapshot().laps.length).to.be.greaterThan(0);
      engine.endSession();
      expect(engine.snapshot().laps).to.deep.equal([]);
    });

    it(`should ignore live frames while no session is open ${TestTypes.UNIT}`, () => {
      engine.endSession();
      engine.onLive(liveFrame({ ts: 1, lapCompleted: 50, sessionTime: 1 }), 1);
      engine.onLive(liveFrame({ ts: 2, lapCompleted: 51, sessionTime: 2 }), 2);
      expect(engine.snapshot().laps).to.deep.equal([]);
    });

    it(`should start a new session with its key and no confidence ${TestTypes.UNIT}`, () => {
      simulate(engine, green(3), { startFuel: 60 });
      engine.endSession();
      engine.startSession('123:1');
      expect(engine.snapshot().sessionKey).to.equal('123:1');
      expect(engine.snapshot().fuel.confidence).to.equal('none');
    });

    it(`should expose the session key while a session is open ${TestTypes.UNIT}`, () => {
      expect(engine.currentSessionKey).to.equal('123:0');
    });

    it(`should clear the session key when the session ends ${TestTypes.UNIT}`, () => {
      engine.endSession();
      expect(engine.currentSessionKey).to.equal(null);
    });

    it(`should discard the open lap when the session ends ${TestTypes.UNIT}`, () => {
      engine = build({ liveGapMs: GAP_OFF, sessionGapMs: GAP_OFF });
      startLap(engine);
      engine.endSession();
      engine.startSession('123:1');
      tick(engine, 91000, { lapCompleted: 2 }, { fuelLevel: 47 });
      expect(laps).to.have.length(1);
    });

    it(`should record no lap across a session change that arrives mid-lap ${TestTypes.UNIT}`, () => {
      engine = build({ liveGapMs: GAP_OFF, sessionGapMs: GAP_OFF });
      startLap(engine);
      const before = laps.length;

      engine.startSession('123:1');

      expect(laps).to.have.length(before);
    });
  });

  describe('setTankCapacity', () => {
    const cases: Array<[number | null | undefined, number | null | undefined, number | null]> = [
      [60, 1, 60],
      [60, 0.9, 54],
      [60, null, 60],
      [60, 0, 60],
      [60, 1.5, 60],
      [0, 1, null],
      [-5, 1, null],
      [null, 1, null],
      [undefined, undefined, null],
    ];
    cases.forEach(([litres, pct, expected]) => {
      it(`should report a capacity of ${expected} when the tank is ${litres} L at ${pct} ${TestTypes.UNIT}`, () => {
        engine.setTankCapacity(litres, pct);
        expect(engine.snapshot().fuel.tankCapacity).to.equal(expected);
      });
    });
  });

  describe('snapshot', () => {
    it(`should report null ages and car state before any frame ${TestTypes.UNIT}`, () => {
      const snap = engine.snapshot(5000);
      expect(snap).to.include({
        computedAt: 5000,
        liveAgeMs: null,
        sessionAgeMs: null,
        onPitRoad: null,
        currentLap: null,
      });
    });

    it(`should report the current lap and pit road state from the latest live frame ${TestTypes.UNIT}`, () => {
      engine.onLive(liveFrame({ ts: 1000, lap: 7, onPitRoad: true }), 1000);
      expect(engine.snapshot()).to.include({ currentLap: 7, onPitRoad: true });
    });

    it(`should report low confidence after one fuel-valid lap ${TestTypes.UNIT}`, () => {
      simulate(engine, green(1), { startFuel: 60 });
      expect(engine.snapshot().fuel).to.include({ confidence: 'low', validLaps: 1 });
    });

    it(`should report medium confidence after three fuel-valid laps ${TestTypes.UNIT}`, () => {
      simulate(engine, green(3), { startFuel: 60 });
      expect(engine.snapshot().fuel).to.include({ confidence: 'medium', validLaps: 3 });
    });

    it(`should keep only the newest 20 laps ${TestTypes.UNIT}`, () => {
      simulate(engine, green(25), { startFuel: 100 });
      const snapLaps = engine.snapshot().laps;
      expect(snapLaps).to.have.length(20);
      expect(snapLaps[19].lap).to.equal(26);
    });

    it(`should keep no more laps than historyLaps ${TestTypes.UNIT}`, () => {
      engine = build({ historyLaps: 3 });
      simulate(engine, green(5), { startFuel: 60 });
      expect(engine.snapshot().laps.map((l) => l.lap)).to.deep.equal([4, 5, 6]);
    });

    it(`should decode pit service flags and report data age ${TestTypes.UNIT}`, () => {
      engine.onSession(
        sessionFrame({
          ts: 1000,
          fuelLevel: 20,
          pitSvFlags: 0x01 | 0x02 | 0x10,
          pitRepairLeft: 12,
        }),
        1000,
      );
      engine.onLive(liveFrame({ ts: 1000, pitSvFuel: 30 }), 1500);
      const snap = engine.snapshot(2000);
      expect(snap.pit.service.tiresRequested).to.deep.equal({
        lf: true,
        rf: true,
        lr: false,
        rr: false,
      });
      expect(snap.pit.service.fuelFill).to.equal(true);
      expect(snap.pit.service.pitSvFuel).to.equal(30);
      expect(snap.pit.service.repairLeft).to.equal(12);
      expect(snap.sessionAgeMs).to.equal(1000);
      expect(snap.liveAgeMs).to.equal(500);
    });

    it(`should report null service flags when the session gives none ${TestTypes.UNIT}`, () => {
      expect(engine.snapshot().pit.service).to.include({
        tiresRequested: null,
        fuelFill: null,
        fastRepair: null,
        windshieldTearoff: null,
      });
    });
  });

  it(`should keep the shared fuel model in step (rolling lap time replaces the 90 s constant) ${TestTypes.UNIT}`, () => {
    simulate(engine, green(4, 120, 3), { startFuel: 60, timeRemain: () => 1200 });
    expect(engine.fuelModel.referenceLapTime()!).to.be.closeTo(120, 0.2);
    expect(engine.fuelModel.getSnapshot().burnRatePerLap).to.be.closeTo(3, 0.05);
  });

  // Docs/Specs/pit-plan-fuel-estimate.md: the client's driver is out of the car, so only the field arrays arrive.
  describe('estimate without in-car fuel', () => {
    /** A lean frame pair: our car (index 0) at `lap`, no fuel, no player lap or pit road. */
    const lean = (
      ts: number,
      lap: number,
      p: { onPit?: boolean; lastLapTime?: number; timeRemain?: number; flags?: number } = {},
    ): void => {
      engine.onLive(
        liveFrame({
          ts,
          sessionTime: ts / 1000,
          lapCompleted: null,
          onPitRoad: null,
          sessionFlags: p.flags ?? 0,
        }),
        ts,
      );
      engine.onSession(
        sessionFrame({
          ts,
          carIdxLapCompleted: [lap],
          carIdxOnPitRoad: [p.onPit ?? false],
          carIdxLastLapTime: [p.lastLapTime ?? 100],
          sessionTimeRemain: p.timeRemain ?? null,
        }),
        ts,
      );
    };
    /** Laps `from`..`to` in turn, one frame each, 100 s apart. */
    const laps_ = (from: number, to: number, p: Parameters<typeof lean>[2] = {}): void => {
      for (let lap = from; lap <= to; lap++) lean(lap * 100_000, lap, p);
    };

    beforeEach(() => {
      engine = build({ liveGapMs: GAP_OFF, sessionGapMs: GAP_OFF });
      // As the pipeline does from the session event.
      engine.setTankCapacity(75, 0);
      engine.setPlayerCarIdx(0);
    });

    it(`should count down from a full tank at the start with the set fuel per lap ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(0, 4);
      expect(engine.snapshot().fuel).to.deep.include({
        source: 'estimated',
        perLapSource: 'configured',
        anchor: { kind: 'start', lap: 0, litres: 75 },
        level: 65,
        perLapAverage: 2.5,
        lapsOfFuel: 26,
      });
    });

    it(`should not assume a full tank at the start once the car has run longer than a tank lasts ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(40, 41);
      const snap = engine.snapshot();
      expect(snap.fuel).to.include({ source: 'none', level: null });
      expect(snap.pit.recommendation.missing).to.include('fuel level');
    });

    it(`should report no estimate and ask for fuel per lap when none is measured or set ${TestTypes.UNIT}`, () => {
      laps_(0, 3);
      const snap = engine.snapshot();
      expect(snap.fuel).to.include({ source: 'none', perLapSource: null, level: null });
      expect(snap.pit.recommendation.missing.join(' ')).to.contain('set it for this car and track');
    });

    it(`should anchor on a full tank where the car left pit road ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(30, 30, { onPit: true });
      laps_(31, 35);
      expect(engine.snapshot().fuel).to.deep.include({
        source: 'estimated',
        anchor: { kind: 'stop', lap: 31, litres: 75 },
        level: 65,
      });
    });

    it(`should anchor a stop on the set fill instead of a full tank ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: 50 });
      laps_(30, 30, { onPit: true });
      laps_(31, 31);
      expect(engine.snapshot().fuel.anchor).to.deep.equal({ kind: 'stop', lap: 31, litres: 50 });
    });

    it(`should cap a set fill at the tank ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: 100 });
      laps_(30, 30, { onPit: true });
      laps_(31, 31);
      expect(engine.snapshot().fuel.anchor).to.deep.equal({ kind: 'stop', lap: 31, litres: 75 });
    });

    it(`should count down from the last in-car reading ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2, stopFill: null });
      tick(engine, 1_000_000, { lapCompleted: 10 }, { fuelLevel: 40, carIdxLapCompleted: [10] });
      laps_(11, 13);
      expect(engine.snapshot().fuel).to.deep.include({
        source: 'estimated',
        anchor: { kind: 'reading', lap: 10, litres: 40 },
        level: 34,
      });
    });

    it(`should anchor a reading on the lap of the frame it came in, though the live frame still shows the lap before ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      engine.onLive(liveFrame({ ts: 1_000_000, lapCompleted: 9 }), 1_000_000);
      engine.onSession(
        sessionFrame({ ts: 1_000_000, fuelLevel: 30, carIdxLapCompleted: [10] }),
        1_000_000,
      );
      expect(engine.snapshot().fuel.anchor).to.deep.equal({ kind: 'reading', lap: 10, litres: 30 });
    });

    it(`should anchor on the first reading of a lap, the fuel at the line ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      tick(engine, 1_000_000, { lapCompleted: 10 }, { fuelLevel: 40, carIdxLapCompleted: [10] });
      tick(engine, 1_050_000, { lapCompleted: 10 }, { fuelLevel: 38.8, carIdxLapCompleted: [10] });
      laps_(11, 11);
      expect(engine.snapshot().fuel).to.deep.include({
        anchor: { kind: 'reading', lap: 10, litres: 40 },
        level: 37.5,
      });
    });

    it(`should anchor again on a reading that went up within the lap ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      tick(engine, 1_000_000, { lapCompleted: 10 }, { fuelLevel: 5, carIdxLapCompleted: [10] });
      tick(engine, 1_050_000, { lapCompleted: 10 }, { fuelLevel: 60, carIdxLapCompleted: [10] });
      expect(engine.snapshot().fuel.anchor).to.deep.equal({ kind: 'reading', lap: 10, litres: 60 });
    });

    it(`should let a real reading after a stop replace the assumed fill ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2, stopFill: null });
      laps_(30, 30, { onPit: true });
      laps_(31, 31);
      tick(engine, 3_150_000, { lapCompleted: 31 }, { fuelLevel: 60, carIdxLapCompleted: [31] });
      expect(engine.snapshot().fuel).to.deep.include({
        source: 'live',
        anchor: { kind: 'reading', lap: 31, litres: 60 },
        level: 60,
      });
    });

    it(`should prefer fuel per lap measured this session to the set one ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 9, stopFill: null });
      simulate(engine, green(4, 90, 2.5), { startFuel: 60 });
      const fuel = engine.snapshot().fuel;
      expect(fuel.source).to.equal('live');
      expect(fuel.perLapSource).to.equal('measured');
      expect(fuel.perLapAverage!).to.be.closeTo(2.5, 0.01);
    });

    it(`should never estimate below empty ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(30, 30, { onPit: true });
      laps_(31, 31);
      laps_(70, 70);
      expect(engine.snapshot().fuel.level).to.equal(0);
    });

    it(`should go back to the live reading when in-car fuel returns ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(0, 4);
      tick(engine, 500_000, { lapCompleted: 5 }, { fuelLevel: 63, carIdxLapCompleted: [5] });
      expect(engine.snapshot().fuel).to.include({ source: 'live', level: 63 });
    });

    it(`should estimate race laps in a timed race from our green laps in the field ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(0, 3, { lastLapTime: 100 });
      lean(400_000, 4, { onPit: true, lastLapTime: 150 });
      lean(500_000, 5, { lastLapTime: 160 });
      lean(600_000, 6, { lastLapTime: 100, timeRemain: 1000 });
      const fuel = engine.snapshot().fuel;
      expect(fuel).to.include({ raceLapsRemaining: 10, raceLapsEstimated: true });
    });

    it(`should leave caution laps out of the field pace ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(0, 2, { lastLapTime: 100 });
      laps_(3, 4, { lastLapTime: 200, flags: SessionFlags.caution });
      lean(500_000, 5, { lastLapTime: 100, timeRemain: 1000 });
      expect(engine.snapshot().fuel.raceLapsRemaining).to.equal(10);
    });

    it(`should spell out the estimate in the recommendation's assumptions ${TestTypes.UNIT}`, () => {
      engine.setFuelSettings({ fuelPerLap: 2.5, stopFill: null });
      laps_(30, 30, { onPit: true });
      laps_(31, 34);
      lean(3_500_000, 35, { timeRemain: 3600 });
      const rec = engine.snapshot().pit.recommendation;
      expect(rec.missing).to.deep.equal([]);
      expect(rec.assumptions).to.include(
        'Fuel estimated: full tank (75 L) at the stop on lap 31, 4 laps × 2.50 L/lap (set)',
      );
      expect(rec.assumptions).to.include('Fuel per lap 2.50 L — set for this car and track');
    });
  });

  describe('the next stop', () => {
    const lean = (ts: number, lapsDone: number) =>
      sessionFrame({ ts, carIdxLapCompleted: [lapsDone], carIdxOnPitRoad: [false] });
    const stint = { stintNo: 1, startLap: 0, endLap: 20, closedReason: 'pit_entry' };
    const withHistory = (marks = new Map()) => {
      const e = build({
        history: () => ({
          stints: [stint, { stintNo: 2, startLap: 21, endLap: null, closedReason: null }],
          stopDurations: new Map(),
          marks,
          earlier: { fuelPerLap: null, lapTime: null },
        }),
      });
      e.setTankCapacity(75, 1);
      e.setFuelSettings({ fuelPerLap: 3, stopFill: null });
      e.setPlayerCarIdx(0);
      e.onSession(lean(1000, 30), 1000);
      return e;
    };

    it(`should count fuel from a stop only the stints saw ${TestTypes.UNIT}`, () => {
      const got = withHistory().snapshot(1000);
      expect(got.fuel).to.include({ source: 'estimated', level: 45 });
      expect(got.pit.nextStop).to.include({ fromLap: 20, pitLap: 45 });
    });

    it(`should not count a stop marked as taking no fuel as a fill ${TestTypes.UNIT}`, () => {
      const got = withHistory(new Map([[20, { lap: 20, mark: 'none' as const, litres: null }]]));
      expect(got.snapshot(1000).fuel.anchor?.kind).to.not.equal('stop');
    });
  });
});
