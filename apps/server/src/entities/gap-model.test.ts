import { expect } from 'chai';
import type { CarState } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { GapModelEngine, type GapUpdateResult } from './gap-model.js';

interface CarSpec {
  carIdx: number;
  /** CarIdxF2Time: seconds behind the leader. */
  f2: number;
  position?: number;
  /** Defaults to `position`. */
  classPosition?: number;
  carClassId?: number;
  lapCompleted?: number;
  lastLapTime?: number;
  bestLapTime?: number;
}

/** Cars in position order, all in class 0, unless a spec says otherwise. */
function makeField(specs: CarSpec[]): Record<number, CarState> {
  const field: Record<number, CarState> = {};
  specs.forEach((spec, i) => {
    field[spec.carIdx] = {
      carIdx: spec.carIdx,
      driverName: `Driver ${spec.carIdx}`,
      carNumber: String(spec.carIdx),
      teamName: '',
      carClassId: spec.carClassId ?? 0,
      lapDistPct: 0,
      trackSurface: 1,
      position: spec.position ?? i + 1,
      classPosition: spec.classPosition ?? spec.position ?? i + 1,
      lapCompleted: spec.lapCompleted ?? 5,
      lastLapTime: spec.lastLapTime ?? 90,
      bestLapTime: spec.bestLapTime ?? 89.5,
      estimatedLapTime: 0,
      gapToLeader: spec.f2,
      onPitRoad: false,
      tireCompound: 'Soft',
      fastRepairsUsed: 0,
      pitEntryTime: null,
      pitExitTime: null,
      lastPitLap: null,
      lapsSinceLastPit: null,
      estimatedPitDuration: null,
      pitStops: 0,
      driverId: null,
      stintNo: null,
      stintStartedAt: null,
      status: 'racing',
      paceAvg: null,
      paceLaps: 0,
      driversSeen: null,
      startPosition: null,
    };
  });
  return field;
}

/** Car 0 leads car 1 by `gap`; `trail` overrides the trailing car. */
const twoCars = (gap: number, trail: Partial<CarSpec> = {}) =>
  makeField([
    { carIdx: 0, f2: 0 },
    { carIdx: 1, f2: gap, ...trail },
  ]);

/** Updates the two-car field at each `[t, gap]`, returning every result. */
function drive(
  engine: GapModelEngine,
  frames: Array<[number, number]>,
  trail: Partial<CarSpec> = {},
): GapUpdateResult[] {
  return frames.map(([t, gap]) => engine.update(twoCars(gap, trail), t));
}

const eventsOf = (results: GapUpdateResult[]) => results.flatMap((r) => r.events);
const typesOf = (results: GapUpdateResult[]) => eventsOf(results).map((e) => e.type);

// A gap shrinking 1/256 s every 4 s (slope −2^-10 s/s, exact in binary) times a 102.4 s lap is exactly 0.1 s/lap.
const AT_CLOSING_THRESHOLD: Array<[number, number]> = [
  [0, 3],
  [4_000, 3 - 4 / 1024],
  [8_000, 3 - 8 / 1024],
];
// Twice as fast: 0.2 s/lap.
const ABOVE_CLOSING_THRESHOLD: Array<[number, number]> = [
  [0, 3],
  [4_000, 3 - 8 / 1024],
  [8_000, 3 - 16 / 1024],
];
const LAP_102_4 = { lastLapTime: 102.4 };

describe('GapModelEngine', () => {
  let engine: GapModelEngine;

  beforeEach(() => {
    engine = new GapModelEngine();
  });

  describe('pairing', () => {
    it(`should leave out a car at position 0 ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0, position: 1 },
          { carIdx: 1, f2: 0, position: 0 },
          { carIdx: 2, f2: 5, position: 2 },
        ]),
        0,
      );

      expect(engine.getEntries().map((e) => [e.leadCarIdx, e.trailCarIdx])).to.deep.equal([[0, 2]]);
    });

    it(`should leave out a car that is not in the world (lap -1) ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0 },
          { carIdx: 1, f2: 2, lapCompleted: -1 },
          { carIdx: 2, f2: 5 },
        ]),
        0,
      );

      expect(engine.getEntries().map((e) => [e.leadCarIdx, e.trailCarIdx])).to.deep.equal([[0, 2]]);
    });

    it(`should leave out a car at class position 0 ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0, position: 1 },
          { carIdx: 1, f2: 2, position: 2, classPosition: 0 },
          { carIdx: 2, f2: 5, position: 3, classPosition: 2 },
        ]),
        0,
      );

      expect(engine.getEntries().map((e) => [e.leadCarIdx, e.trailCarIdx])).to.deep.equal([[0, 2]]);
    });

    it(`should pair cars by class position, not by car index ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 9, f2: 10, position: 3 },
          { carIdx: 5, f2: 0, position: 1 },
          { carIdx: 2, f2: 5, position: 2 },
        ]),
        0,
      );

      expect(engine.getEntries().map((e) => [e.leadCarIdx, e.trailCarIdx])).to.deep.equal([
        [5, 2],
        [2, 9],
      ]);
    });

    it(`should pair cars within their class when two classes are interleaved overall ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0, position: 1, carClassId: 10, classPosition: 1 },
          { carIdx: 1, f2: 2, position: 2, carClassId: 20, classPosition: 1 },
          { carIdx: 2, f2: 4, position: 3, carClassId: 10, classPosition: 2 },
          { carIdx: 3, f2: 6, position: 4, carClassId: 20, classPosition: 2 },
        ]),
        0,
      );

      expect(engine.getEntries().map((e) => [e.leadCarIdx, e.trailCarIdx])).to.have.deep.members([
        [0, 2],
        [1, 3],
      ]);
    });

    it(`should measure a class pair's gap between its own two cars ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0, position: 1, carClassId: 10, classPosition: 1 },
          { carIdx: 1, f2: 2, position: 2, carClassId: 20, classPosition: 1 },
          { carIdx: 2, f2: 4.5, position: 3, carClassId: 10, classPosition: 2 },
        ]),
        0,
      );

      expect(engine.getEntries()).to.have.length(1);
      expect(engine.getEntries()[0]).to.include({ leadCarIdx: 0, trailCarIdx: 2, gapSeconds: 4.5 });
    });

    it(`should give no pair to a class of one car ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0, position: 1, carClassId: 10, classPosition: 1 },
          { carIdx: 1, f2: 0.5, position: 2, carClassId: 20, classPosition: 1 },
        ]),
        0,
      );

      expect(engine.getEntries()).to.deep.equal([]);
    });

    it(`should keep a car's class pair when it passes a car of another class ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0, position: 1, carClassId: 10, classPosition: 1 },
          { carIdx: 1, f2: 0.5, position: 2, carClassId: 20, classPosition: 1 },
          { carIdx: 2, f2: 0.8, position: 3, carClassId: 10, classPosition: 2 },
        ]),
        0,
      );

      const result = engine.update(
        makeField([
          { carIdx: 0, f2: 0, position: 1, carClassId: 10, classPosition: 1 },
          { carIdx: 2, f2: 0.4, position: 2, carClassId: 10, classPosition: 2 },
          { carIdx: 1, f2: 0.5, position: 3, carClassId: 20, classPosition: 1 },
        ]),
        100,
      );

      expect(result.events).to.deep.equal([]);
      expect(engine.getEntries()).to.have.length(1);
      expect(engine.getEntries()[0]).to.include({
        leadCarIdx: 0,
        trailCarIdx: 2,
        battleStatus: 'battle',
      });
    });

    it(`should track no pairs when only one car is classified ${TestTypes.UNIT}`, () => {
      engine.update(
        makeField([
          { carIdx: 0, f2: 0 },
          { carIdx: 1, f2: 0, position: 0 },
        ]),
        0,
      );

      expect(engine.getEntries()).to.deep.equal([]);
    });

    it(`should keep one pair through a pass without a second gap:battle ${TestTypes.UNIT}`, () => {
      engine.update(twoCars(0.5), 0);

      const result = engine.update(
        makeField([
          { carIdx: 1, f2: 0 },
          { carIdx: 0, f2: 0.3 },
        ]),
        100,
      );

      expect(result.events).to.deep.equal([]);
      expect(engine.getEntries()).to.have.length(1);
      expect(engine.getEntries()[0]).to.include({
        leadCarIdx: 1,
        trailCarIdx: 0,
        battleStatus: 'battle',
      });
    });
  });

  describe('pruning', () => {
    const between = (aGap: number, cGap: number) =>
      makeField([
        { carIdx: 0, f2: 0 },
        { carIdx: 2, f2: cGap },
        { carIdx: 1, f2: aGap },
      ]);

    it(`should remove a pair that is no longer adjacent ${TestTypes.UNIT}`, () => {
      engine.update(twoCars(5), 0);

      engine.update(between(5, 2), 100);

      expect(engine.getEntries().map((e) => [e.leadCarIdx, e.trailCarIdx])).to.deep.equal([
        [0, 2],
        [2, 1],
      ]);
    });

    it(`should emit gap:resolved when a pair in battle is removed ${TestTypes.UNIT}`, () => {
      engine.update(twoCars(0.5), 0);

      const result = engine.update(between(5, 2), 100);

      expect(result.events).to.deep.include({
        type: 'gap:resolved',
        payload: { leadCarIdx: 0, trailCarIdx: 1 },
      });
    });

    it(`should emit gap:resolved when a closing pair is removed ${TestTypes.UNIT}`, () => {
      drive(engine, ABOVE_CLOSING_THRESHOLD, LAP_102_4);

      const result = engine.update(between(5, 2), 9_000);

      expect(result.events).to.deep.include({
        type: 'gap:resolved',
        payload: { leadCarIdx: 0, trailCarIdx: 1 },
      });
    });

    it(`should emit nothing when an open pair is removed ${TestTypes.UNIT}`, () => {
      engine.update(twoCars(5), 0);

      const result = engine.update(between(5, 2), 100);

      expect(result.events).to.deep.equal([]);
    });

    it(`should start a pair that forms again with no rate ${TestTypes.UNIT}`, () => {
      drive(engine, ABOVE_CLOSING_THRESHOLD, LAP_102_4);
      engine.update(between(5, 2), 9_000);

      engine.update(twoCars(5), 10_000);

      expect(engine.getEntries()[0].closingRate).to.equal(null);
    });
  });

  describe('closing rate', () => {
    it(`should be null while the samples span less than 5000 ms ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 3],
        [2_500, 2.99],
        [4_999, 2.98],
      ]);

      expect(engine.getEntries()[0].closingRate).to.equal(null);
    });

    it(`should be null with only two samples ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 3],
        [6_000, 2.9],
      ]);

      expect(engine.getEntries()[0].closingRate).to.equal(null);
    });

    it(`should be null when the trailing car has no lap time ${TestTypes.UNIT}`, () => {
      drive(
        engine,
        [
          [0, 3],
          [3_000, 2.97],
          [6_000, 2.94],
        ],
        { lastLapTime: 0, bestLapTime: 0 },
      );

      expect(engine.getEntries()[0].closingRate).to.equal(null);
    });

    it(`should be the gap's slope times the lap time, in seconds per lap ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 3],
        [3_000, 2.97],
        [6_000, 2.94],
      ]);

      expect(engine.getEntries()[0].closingRate).to.be.closeTo(0.9, 1e-9);
    });

    it(`should ignore samples older than 10000 ms ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 9],
        [5_000, 3],
        [8_000, 2.97],
        [11_000, 2.94],
      ]);

      expect(engine.getEntries()[0].closingRate).to.be.closeTo(0.9, 1e-9);
    });

    it(`should prefer the trailing car's last lap time over its best ${TestTypes.UNIT}`, () => {
      drive(
        engine,
        [
          [0, 3],
          [3_000, 2.97],
          [6_000, 2.94],
        ],
        { lastLapTime: 100, bestLapTime: 90 },
      );

      expect(engine.getEntries()[0].closingRate).to.be.closeTo(1, 1e-9);
    });

    it(`should use the best lap time when the last lap time is 0 ${TestTypes.UNIT}`, () => {
      drive(
        engine,
        [
          [0, 3],
          [3_000, 2.97],
          [6_000, 2.94],
        ],
        { lastLapTime: 0, bestLapTime: 80 },
      );

      expect(engine.getEntries()[0].closingRate).to.be.closeTo(0.8, 1e-9);
    });
  });

  describe('lapped pairs', () => {
    it(`should keep a pair open when the trailing car's gap to the leader is negative ${TestTypes.UNIT}`, () => {
      const result = engine.update(twoCars(-1), 0);

      expect(engine.getEntries()[0].battleStatus).to.equal('open');
      expect(result.events).to.deep.equal([]);
    });

    it(`should keep a pair open when the gap is above 0.8 of a lap ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 80],
        [3_000, 79.7],
        [6_000, 79.4],
      ]);

      expect(engine.getEntries()[0].battleStatus).to.equal('open');
    });

    it(`should not treat a large gap as lapped while the lap time is unknown ${TestTypes.UNIT}`, () => {
      drive(
        engine,
        [
          [0, 0.5],
          [100, 80],
        ],
        { lastLapTime: 0, bestLapTime: 0 },
      );

      expect(engine.getEntries()[0].battleStatus).to.equal('battle');
    });
  });

  describe('statuses', () => {
    it(`should be battle at a gap of exactly 1.0 s ${TestTypes.UNIT}`, () => {
      engine.update(twoCars(1.0), 0);

      expect(engine.getEntries()[0].battleStatus).to.equal('battle');
    });

    it(`should stay battle while the gap is 1.4 s ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 0.5],
        [100, 1.4],
      ]);

      expect(engine.getEntries()[0].battleStatus).to.equal('battle');
    });

    it(`should resolve once the gap has stayed above 1.5 s for 2000 ms ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 0.5],
        [1_000, 1.6],
        [3_000, 1.6],
      ]);

      expect(engine.getEntries()[0].battleStatus).to.equal('resolved');
    });

    it(`should stay battle when the gap has been above 1.5 s for 1999 ms ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 0.5],
        [1_000, 1.6],
        [2_999, 1.6],
      ]);

      expect(engine.getEntries()[0].battleStatus).to.equal('battle');
    });

    it(`should restart the resolve count when the gap dips to 1.5 s ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 0.5],
        [1_000, 1.6],
        [2_000, 1.5],
        [3_000, 1.6],
        [4_000, 1.6],
      ]);

      expect(engine.getEntries()[0].battleStatus).to.equal('battle');
    });

    it(`should start closing when the rate is above 0.1 s/lap ${TestTypes.UNIT}`, () => {
      drive(engine, ABOVE_CLOSING_THRESHOLD, LAP_102_4);

      expect(engine.getEntries()[0]).to.include({ closingRate: 0.2, battleStatus: 'closing' });
    });

    it(`should stay open when the rate is exactly 0.1 s/lap ${TestTypes.UNIT}`, () => {
      drive(engine, AT_CLOSING_THRESHOLD, LAP_102_4);

      expect(engine.getEntries()[0]).to.include({ closingRate: 0.1, battleStatus: 'open' });
    });

    it(`should stop closing when the rate falls to 0 ${TestTypes.UNIT}`, () => {
      const last = ABOVE_CLOSING_THRESHOLD[2][1];
      drive(engine, [...ABOVE_CLOSING_THRESHOLD, [12_000, last], [16_000, last]], LAP_102_4);

      expect(engine.getEntries()[0]).to.include({ closingRate: 0, battleStatus: 'open' });
    });

    it(`should go from resolved to closing when the gap shrinks again ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 0.5],
        [1_000, 3],
        [3_000, 3],
        [7_000, 2.9],
        [12_000, 2.8],
      ]);

      expect(engine.getEntries()[0].battleStatus).to.equal('closing');
    });
  });

  describe('events', () => {
    it(`should emit gap:battle once when a pair comes within 1.0 s ${TestTypes.UNIT}`, () => {
      const results = drive(engine, [
        [0, 0.5],
        [100, 0.5],
        [200, 0.5],
      ]);

      expect(eventsOf(results)).to.deep.equal([
        { type: 'gap:battle', payload: { leadCarIdx: 0, trailCarIdx: 1, gapSeconds: 0.5 } },
      ]);
    });

    it(`should emit gap:closing once with the laps to contact ${TestTypes.UNIT}`, () => {
      const results = drive(
        engine,
        [...ABOVE_CLOSING_THRESHOLD, [9_000, 3 - 18 / 1024]],
        LAP_102_4,
      );

      const closing = eventsOf(results).filter((e) => e.type === 'gap:closing');
      expect(closing).to.have.length(1);
      expect(closing[0].payload).to.deep.include({
        leadCarIdx: 0,
        trailCarIdx: 1,
        gapSeconds: 3 - 16 / 1024,
      });
      expect(closing[0].payload.lapsToContact).to.be.closeTo((3 - 16 / 1024) / 0.2, 1e-9);
    });

    it(`should emit gap:resolved when a battle resolves ${TestTypes.UNIT}`, () => {
      const results = drive(engine, [
        [0, 0.5],
        [1_000, 1.6],
        [3_000, 1.6],
      ]);

      expect(results[2].events).to.deep.equal([
        { type: 'gap:resolved', payload: { leadCarIdx: 0, trailCarIdx: 1 } },
      ]);
    });

    it(`should emit gap:resolved when a pair stops closing ${TestTypes.UNIT}`, () => {
      const last = ABOVE_CLOSING_THRESHOLD[2][1];
      const results = drive(
        engine,
        [...ABOVE_CLOSING_THRESHOLD, [12_000, last], [16_000, last]],
        LAP_102_4,
      );

      expect(results[4].events).to.deep.equal([
        { type: 'gap:resolved', payload: { leadCarIdx: 0, trailCarIdx: 1 } },
      ]);
    });

    it(`should emit gap:resolved when a pair in battle becomes lapped ${TestTypes.UNIT}`, () => {
      const results = drive(engine, [
        [0, 0.5],
        [100, 80],
      ]);

      expect(engine.getEntries()[0].battleStatus).to.equal('open');
      expect(results[1].events).to.deep.equal([
        { type: 'gap:resolved', payload: { leadCarIdx: 0, trailCarIdx: 1 } },
      ]);
    });

    it(`should emit gap:pulling_away once while the gap in a battle grows fast ${TestTypes.UNIT}`, () => {
      const results = drive(engine, [
        [0, 0.5],
        [3_000, 0.53],
        [6_000, 0.56],
        [9_000, 0.59],
      ]);

      expect(typesOf(results).filter((t) => t === 'gap:pulling_away')).to.have.length(1);
    });

    it(`should report the gap's growth per lap as a positive gapDelta ${TestTypes.UNIT}`, () => {
      const results = drive(engine, [
        [0, 0.5],
        [3_000, 0.53],
        [6_000, 0.56],
      ]);

      const event = eventsOf(results).find((e) => e.type === 'gap:pulling_away');
      expect(event?.payload).to.deep.include({ leadCarIdx: 0, trailCarIdx: 1 });
      expect(event?.payload.gapDelta).to.be.closeTo(0.9, 1e-9);
    });

    it(`should emit gap:pulling_away again after the growth stops and restarts ${TestTypes.UNIT}`, () => {
      const results = drive(engine, [
        [0, 0.5],
        [3_000, 0.53],
        [6_000, 0.56],
        [9_000, 0.59],
        [13_000, 0.59],
        [17_000, 0.59],
        [20_000, 0.59],
        [23_000, 0.62],
        [26_000, 0.65],
      ]);

      expect(typesOf(results).filter((t) => t === 'gap:pulling_away')).to.have.length(2);
    });

    it(`should not emit gap:pulling_away while the gap shrinks ${TestTypes.UNIT}`, () => {
      const results = drive(engine, [
        [0, 0.9],
        [3_000, 0.8],
        [6_000, 0.7],
      ]);

      expect(typesOf(results)).to.not.include('gap:pulling_away');
    });
  });

  describe('#reset', () => {
    it(`should forget every pair ${TestTypes.UNIT}`, () => {
      engine.update(twoCars(0.5), 0);

      engine.reset();

      expect(engine.getEntries()).to.deep.equal([]);
    });

    it(`should forget the samples so the next rate starts over ${TestTypes.UNIT}`, () => {
      drive(engine, [
        [0, 3],
        [3_000, 2.97],
      ]);

      engine.reset();
      engine.update(twoCars(2.94), 6_000);

      expect(engine.getEntries()[0].closingRate).to.equal(null);
    });
  });
});
