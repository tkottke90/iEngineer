import type {
  CarState,
  FuelAnalysis,
  HeroState,
  RaceState,
  StrategySnapshot,
  NextStop,
} from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import {
  classNeighbours,
  confidenceLine,
  fuelLevelLine,
  lastLapPart,
  tankFraction,
  deltaTone,
  formatDelta,
  formatElapsed,
  formatLapTime,
  formatPosition,
  gapBetween,
  gearLabel,
  kph,
  pitIn,
  stintProgress,
} from './driver-view.utils';

function car(over: Partial<CarState>): CarState {
  return {
    carIdx: 0,
    carClassId: 1,
    classPosition: 1,
    position: 1,
    gapToLeader: 0,
    lastLapTime: 100,
    bestLapTime: 99,
    ...over,
  } as CarState;
}

function strategy(
  over: { lapsOfFuel?: number | null; canFinish?: boolean | null } = {},
): StrategySnapshot {
  return {
    fuel: { lapsOfFuel: over.lapsOfFuel ?? null },
    pit: { recommendation: { canFinishWithoutStop: over.canFinish ?? null } },
  } as unknown as StrategySnapshot;
}

describe('gapBetween', () => {
  it('is the difference in time behind the leader', () => {
    expect(gapBetween(car({ gapToLeader: 10 }), car({ gapToLeader: 11.4 }))).toBeCloseTo(1.4);
  });

  it('is lapped when the trailing car is behind by more than 80% of its last lap', () => {
    expect(gapBetween(car({ gapToLeader: 0 }), car({ gapToLeader: 81, lastLapTime: 100 }))).toBe(
      'lapped',
    );
  });

  it('is not lapped at 80% of a lap exactly', () => {
    expect(gapBetween(car({ gapToLeader: 0 }), car({ gapToLeader: 80, lastLapTime: 100 }))).toBe(
      80,
    );
  });

  it('falls back to the best lap when there is no last lap', () => {
    expect(
      gapBetween(
        car({ gapToLeader: 0 }),
        car({ gapToLeader: 50, lastLapTime: 0, bestLapTime: 60 }),
      ),
    ).toBe('lapped');
  });

  it('is lapped when the trailing car has a negative time behind the leader', () => {
    expect(gapBetween(car({ gapToLeader: 0 }), car({ gapToLeader: -1 }))).toBe('lapped');
  });

  it('cannot call a pair lapped without any lap time', () => {
    expect(gapBetween(car({}), car({ gapToLeader: 500, lastLapTime: 0, bestLapTime: 0 }))).toBe(
      500,
    );
  });
});

describe('classNeighbours', () => {
  function race(hero: Partial<CarState> | null, cars: Array<Partial<CarState>>): RaceState {
    const field = Object.fromEntries(cars.map((c) => [c.carIdx!, car(c)]));
    return { field, hero: hero ? car(hero) : null } as unknown as RaceState;
  }

  it('finds the cars one class position ahead and behind, with gaps', () => {
    const r = race({ carIdx: 7, classPosition: 3, gapToLeader: 20 }, [
      { carIdx: 7, classPosition: 3, gapToLeader: 20 },
      { carIdx: 12, classPosition: 2, gapToLeader: 18.6 },
      { carIdx: 88, classPosition: 4, gapToLeader: 20.6 },
    ]);
    const { ahead, behind } = classNeighbours(r);
    expect(ahead?.car.carIdx).toBe(12);
    expect(ahead?.gap).toBeCloseTo(1.4);
    expect(behind?.car.carIdx).toBe(88);
    expect(behind?.gap).toBeCloseTo(0.6);
  });

  it('ignores cars of another class', () => {
    const r = race({ carIdx: 7, classPosition: 2, carClassId: 1 }, [
      { carIdx: 7, classPosition: 2, carClassId: 1 },
      { carIdx: 3, classPosition: 1, carClassId: 2 },
    ]);
    expect(classNeighbours(r).ahead).toBeNull();
  });

  it('has no car ahead for the class leader and none behind for the last car', () => {
    const r = race({ carIdx: 7, classPosition: 1 }, [{ carIdx: 7, classPosition: 1 }]);
    expect(classNeighbours(r)).toEqual({ ahead: null, behind: null });
  });

  it('has no neighbours without a player car or a class position', () => {
    expect(classNeighbours(race(null, []))).toEqual({ ahead: null, behind: null });
    expect(classNeighbours(race({ carIdx: 7, classPosition: 0 }, []))).toEqual({
      ahead: null,
      behind: null,
    });
  });
});

describe('formatPosition', () => {
  it('prefixes a position with P', () => expect(formatPosition(3)).toBe('P3'));
  it('is unknown for 0 or null', () => {
    expect(formatPosition(0)).toBe('—');
    expect(formatPosition(null)).toBe('—');
  });
});

describe('formatDelta and deltaTone', () => {
  it('signs a gain with a minus and a loss with a plus', () => {
    expect(formatDelta(-0.314)).toBe('−0.31');
    expect(formatDelta(0.12)).toBe('+0.12');
  });

  it('is unknown without a delta', () => expect(formatDelta(null)).toBe('—'));

  it('is good when faster, bad when slower, neutral inside ±0.05', () => {
    expect(deltaTone(-0.06)).toBe('good');
    expect(deltaTone(0.06)).toBe('bad');
    expect(deltaTone(0.05)).toBe('neutral');
    expect(deltaTone(-0.05)).toBe('neutral');
    expect(deltaTone(null)).toBe('neutral');
  });
});

describe('pitIn', () => {
  it('is the whole laps of fuel left', () => {
    expect(pitIn(strategy({ lapsOfFuel: 18.7 }))).toEqual({
      value: '18',
      unit: 'laps',
      tone: null,
    });
  });

  it('is FINISH when the car can finish without stopping', () => {
    expect(pitIn(strategy({ lapsOfFuel: 4.2, canFinish: true }))).toEqual({
      value: 'FINISH',
      unit: 'no stop needed',
      tone: 'good',
    });
  });

  it('turns bad at 2 laps or fewer', () => {
    expect(pitIn(strategy({ lapsOfFuel: 2.9 })).tone).toBe('bad');
    expect(pitIn(strategy({ lapsOfFuel: 3 })).tone).toBeNull();
  });

  it('says lap for one lap', () => expect(pitIn(strategy({ lapsOfFuel: 1.5 })).unit).toBe('lap'));

  it("takes the pit plan's next stop over the fuel in the tank", () => {
    const planned = (next: { lapsToGo: number | null; noMoreStops?: boolean }) => {
      const s = strategy({ lapsOfFuel: 18.7, canFinish: true });
      const nextStop = { noMoreStops: false, ...next } as NextStop;
      return pitIn({ ...s, pit: { ...s.pit, nextStop } });
    };
    expect(planned({ lapsToGo: 7 })).toEqual({ value: '7', unit: 'laps', tone: null });
    expect(planned({ lapsToGo: 0 })).toEqual({ value: 'NOW', unit: 'due', tone: 'bad' });
    expect(planned({ lapsToGo: null }).value).toBe('—');
    expect(planned({ lapsToGo: null, noMoreStops: true }).value).toBe('FINISH');
  });

  it('is unknown without fuel data or a strategy', () => {
    expect(pitIn(strategy()).value).toBe('—');
    expect(pitIn(null).value).toBe('—');
  });
});

describe('stintProgress with the pit plan', () => {
  const hero = { lapsSinceLastPit: 3 } as HeroState;
  const planned = (next: Partial<NextStop>) => {
    const s = strategy({ lapsOfFuel: 18 });
    const nextStop = {
      fromLap: 588,
      currentLap: 605,
      pitLap: 612,
      noMoreStops: false,
      ...next,
    } as NextStop;
    return stintProgress(hero, { ...s, pit: { ...s.pit, nextStop } });
  };

  it("counts the plan's stint, not the fuel left", () => {
    expect(planned({})).toEqual({ done: 17, total: 24, fraction: 17 / 24 });
  });

  it('has no total without a next stop', () => {
    expect(planned({ pitLap: null })).toEqual({ done: 17, total: null, fraction: null });
    expect(planned({ noMoreStops: true }).total).toBeNull();
    expect(planned({ fromLap: null })).toEqual({ done: 3, total: null, fraction: null });
  });
});

describe('gearLabel', () => {
  it('names reverse and neutral', () => {
    expect(gearLabel(-1)).toBe('R');
    expect(gearLabel(0)).toBe('N');
    expect(gearLabel(5)).toBe('5');
    expect(gearLabel(null)).toBe('—');
  });
});

describe('kph', () => {
  it('converts m/s to whole km/h', () => {
    expect(kph(67.1)).toBe(242);
    expect(kph(null)).toBeNull();
  });
});

describe('formatLapTime', () => {
  it('formats seconds as m:ss.s', () => {
    expect(formatLapTime(102.34)).toBe('1:42.3');
    expect(formatLapTime(65.04)).toBe('1:05.0');
  });
  it('is unknown for 0 or null', () => {
    expect(formatLapTime(0)).toBe('—');
    expect(formatLapTime(null)).toBe('—');
  });
});

describe('formatElapsed', () => {
  it('formats minutes and seconds, adding hours past an hour', () => {
    expect(formatElapsed(2_292_000)).toBe('38:12');
    expect(formatElapsed(3_723_000)).toBe('1:02:03');
    expect(formatElapsed(null)).toBe('—');
  });
});

describe('stintProgress', () => {
  it('is laps driven of laps driven plus laps of fuel', () => {
    const hero = { lapsSinceLastPit: 19 } as HeroState;
    expect(stintProgress(hero, strategy({ lapsOfFuel: 18.4 }))).toEqual({
      done: 19,
      total: 37,
      fraction: 19 / 37,
    });
  });

  it('has no total without fuel data', () => {
    const hero = { lapsSinceLastPit: 19 } as HeroState;
    expect(stintProgress(hero, strategy())).toEqual({ done: 19, total: null, fraction: null });
  });
});

describe('fuel detail', () => {
  const fuel = (over: Partial<FuelAnalysis> = {}): FuelAnalysis =>
    ({
      source: 'live',
      perLapSource: 'measured',
      level: 31.4,
      tankCapacity: 104,
      perLapLast: 3.22,
      perLapAverage: 3.1,
      confidence: 'high',
      validLaps: 12,
      ...over,
    }) as FuelAnalysis;

  it('gives how full the tank is, clamped, or nothing without a level or a capacity', () => {
    expect(tankFraction(fuel({ level: 52, tankCapacity: 104 }))).toBe(0.5);
    expect(tankFraction(fuel({ level: 110, tankCapacity: 104 }))).toBe(1);
    expect(tankFraction(fuel({ level: null }))).toBeNull();
    expect(tankFraction(fuel({ tankCapacity: null }))).toBeNull();
    expect(tankFraction(fuel({ tankCapacity: 0 }))).toBeNull();
  });

  it("gives the last lap's fuel, or nothing before one", () => {
    expect(lastLapPart(fuel())).toBe('last 3.22');
    expect(lastLapPart(fuel({ perLapLast: null }))).toBeNull();
  });

  it('gives the level against the capacity', () => {
    expect(fuelLevelLine(fuel())).toBe('31.4 of 104 L');
    expect(fuelLevelLine(fuel({ tankCapacity: 103.6 }))).toBe('31.4 of 104 L');
    expect(fuelLevelLine(fuel({ tankCapacity: null }))).toBe('31.4 L');
    expect(fuelLevelLine(fuel({ level: null }))).toBeNull();
  });

  it('says how far to trust the fuel figures', () => {
    expect(confidenceLine(fuel())).toBe('Confidence high · 12 green-flag laps');
    expect(confidenceLine(fuel({ confidence: 'medium', validLaps: 3 }))).toBe(
      'Confidence medium · 3 green-flag laps',
    );
    expect(confidenceLine(fuel({ confidence: 'low', validLaps: 1 }))).toBe(
      'Confidence low · 1 green-flag lap',
    );
    expect(confidenceLine(fuel({ confidence: 'none', validLaps: 0 }))).toBe('Confidence: none yet');
  });

  it('says when the figures are not measured laps', () => {
    expect(confidenceLine(fuel({ source: 'estimated', confidence: 'low' }))).toBe(
      'Confidence low · estimated level',
    );
    expect(confidenceLine(fuel({ perLapSource: 'configured', source: 'estimated' }))).toBe(
      'Fuel per lap set for this car and track',
    );
  });
});
