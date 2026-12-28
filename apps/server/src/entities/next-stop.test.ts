import { expect } from 'chai';
import type { StopMark } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { nextStop, type NextStopInput, type StintRow } from './next-stop.js';

/** Stints between stops at the given laps, from the race start, the last one still running. */
function stints(...stopLaps: number[]): StintRow[] {
  const starts = [0, ...stopLaps.map((l) => l + 1)];
  return starts.map((startLap, i) => ({
    stintNo: i + 1,
    startLap,
    endLap: stopLaps[i] ?? null,
    closedReason: i < stopLaps.length ? 'pit_entry' : null,
  }));
}

const marks = (...all: StopMark[]) => new Map(all.map((m) => [m.lap, m]));
const durations = (entries: Array<[number, number]>) => new Map(entries);

function input(over: Partial<NextStopInput> = {}): NextStopInput {
  return {
    stints: [],
    stopDurations: new Map(),
    marks: new Map(),
    currentLap: 10,
    tankCapacity: 75,
    stopFill: null,
    fuelPerLap: { yours: 3, seen: null },
    lapTime: { yours: 100, seen: null },
    reading: null,
    raceLapsRemaining: 200,
    sessionTime: 1000,
    ...over,
  };
}

const run = (over: Partial<NextStopInput> = {}) => nextStop(input(over)).nextStop;

describe('nextStop', () => {
  it(`should predict from tank over fuel per lap before any stop ${TestTypes.UNIT}`, () => {
    expect(run()).to.include({ stintLaps: 25, stintSource: 'yours', pitLap: 25, lapsToGo: 15 });
  });

  it(`should use the median of the stints once three are full ${TestTypes.UNIT}`, () => {
    const got = run({ stints: stints(24, 48, 73), currentLap: 80 });
    expect(got).to.include({ stintLaps: 24, stintSource: 'seen', fullStints: 3, pitLap: 97 });
    expect(got.lapsToGo).to.equal(17);
    expect(got.figures.stintLaps).to.deep.equal({ yours: 25, seen: 24 });
  });

  it(`should leave a stint far short of a tank out ${TestTypes.UNIT}`, () => {
    const got = run({ stints: stints(24, 33, 57, 81), currentLap: 85 });
    expect(got).to.include({ fullStints: 3, stintLaps: 24 });
  });

  it(`should not end a stint at a stop marked as taking no fuel ${TestTypes.UNIT}`, () => {
    const got = run({
      stints: stints(10, 24),
      currentLap: 30,
      marks: marks({ lap: 10, mark: 'none', litres: null }),
    });
    expect(got).to.include({ fromLap: 24, fullStints: 1 });
    expect(got.figures.stintLaps.seen).to.equal(24);
  });

  it(`should treat a very short stop as taking no fuel, until told otherwise ${TestTypes.UNIT}`, () => {
    const base = {
      stints: stints(24, 48, 72, 80),
      currentLap: 85,
      stopDurations: durations([
        [24, 45],
        [48, 46],
        [72, 44],
        [80, 15],
      ]),
    };
    expect(run(base)).to.include({ fromLap: 72 });
    expect(run(base).lastStop).to.include({ lap: 80, mark: 'none', auto: true });
    const told = run({ ...base, marks: marks({ lap: 80, mark: 'fill', litres: null }) });
    expect(told).to.include({ fromLap: 80 });
    expect(told.lastStop).to.include({ auto: false });
  });

  it(`should count a splash from the fuel on arrival plus the litres added ${TestTypes.UNIT}`, () => {
    const got = nextStop(
      input({
        stints: stints(20),
        currentLap: 22,
        marks: marks({ lap: 20, mark: 'splash', litres: 12 }),
      }),
    );
    // Arrived with 75 − 20 × 3 = 15 L, left with 27 L: 9 laps.
    expect(got.nextStop).to.include({ pitLap: 29, lapsToGo: 7 });
    expect(got.fuelAnchor).to.deep.equal({ lap: 20, litres: 27 });
  });

  it(`should not count a stint a splash cut, or the one after it ${TestTypes.UNIT}`, () => {
    const got = run({
      stints: stints(24, 48, 60),
      currentLap: 61,
      marks: marks({ lap: 48, mark: 'splash', litres: 10 }),
    });
    expect(got.fullStints).to.equal(1);
  });

  it(`should let an in-car reading from this stint decide ${TestTypes.UNIT}`, () => {
    const got = run({ reading: { level: 31, lap: 9 } });
    expect(got).to.include({ basis: 'fuel', lapsToGo: 10, pitLap: 20 });
  });

  it(`should ignore a reading from before the last stop ${TestTypes.UNIT}`, () => {
    const got = run({ stints: stints(24), currentLap: 30, reading: { level: 3, lap: 23 } });
    expect(got).to.include({ basis: 'stint', pitLap: 49 });
  });

  describe('joining mid-race', () => {
    const joined: StintRow[] = [{ stintNo: 1, startLap: 600, endLap: null, closedReason: null }];

    it(`should not guess the next stop ${TestTypes.UNIT}`, () => {
      const got = run({ stints: joined, currentLap: 605 });
      expect(got).to.include({ needsLastStop: true, stintLaps: 25, pitLap: null });
      expect(got.ahead).to.deep.equal([]);
    });

    it(`should count from a typed-in last stop ${TestTypes.UNIT}`, () => {
      const got = run({
        stints: joined,
        currentLap: 605,
        marks: marks({ lap: 590, mark: 'entered', litres: null }),
      });
      expect(got).to.include({ needsLastStop: false, fromLap: 590, pitLap: 615 });
    });

    it(`should not count the stint it joined part-way ${TestTypes.UNIT}`, () => {
      const got = run({
        stints: [
          { stintNo: 1, startLap: 600, endLap: 612, closedReason: 'pit_entry' },
          { stintNo: 2, startLap: 613, endLap: null, closedReason: null },
        ],
        currentLap: 620,
      });
      expect(got).to.include({ fullStints: 0, fromLap: 612, pitLap: 637 });
    });
  });

  it(`should not trust a stint closed by a lost connection ${TestTypes.UNIT}`, () => {
    const got = run({
      stints: [
        { stintNo: 1, startLap: 0, endLap: 40, closedReason: 'closed_on_recovery' },
        { stintNo: 2, startLap: 40, endLap: null, closedReason: null },
      ],
      currentLap: 45,
    });
    expect(got).to.include({ fullStints: 0, needsLastStop: true });
  });

  it(`should list three stops ahead and count the rest to the finish ${TestTypes.UNIT}`, () => {
    const got = run();
    expect(got.ahead.map((s) => s.lap)).to.deep.equal([25, 50, 75]);
    expect(got.ahead[0]).to.deep.equal({ lap: 25, inS: 1500, raceTimeS: 2500 });
    // Finish at lap 210: stops at 25, 50, …, 200.
    expect(got.moreAfter).to.equal(5);
  });

  it(`should say there are no more stops when the stint reaches the finish ${TestTypes.UNIT}`, () => {
    expect(run({ raceLapsRemaining: 10 })).to.include({ noMoreStops: true });
  });

  it(`should read due now past the predicted lap ${TestTypes.UNIT}`, () => {
    expect(run({ stints: stints(), currentLap: 25 })).to.include({ lapsToGo: 0 });
  });

  it(`should ask for figures with nothing to go on ${TestTypes.UNIT}`, () => {
    const got = run({ fuelPerLap: { yours: null, seen: null } });
    expect(got).to.include({ stintLaps: null, pitLap: null });
  });
});
