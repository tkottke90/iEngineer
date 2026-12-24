import type {
  CarState,
  FuelAnalysis,
  HeldRepairView,
  HeroState,
  LapRecord,
  PitRecommendation,
  RaceState,
  ServiceState,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import {
  finishLine,
  lastStopLine,
  lossLine,
  measurePitLoss,
  menuCheck,
  menuLine,
  NO_STORED_LOSS,
  pitLossKey,
  pitRejoin,
  readStoredLoss,
  resolvePitLoss,
  writeStoredLoss,
  estimateLine,
  menuKnown,
  settingsLine,
  formatRepair,
  repairLine,
  tyreCorners,
  workingsOf,
} from './pit-plan.utils';

function lap(
  n: number,
  lapTime: number | null,
  exclusions: LapRecord['exclusions'] = [],
): LapRecord {
  return { lap: n, lapTime, exclusions } as LapRecord;
}

function strategy(
  over: {
    laps?: LapRecord[];
    average?: number | null;
    rec?: Partial<PitRecommendation>;
    service?: Partial<ServiceState>;
  } = {},
): StrategySnapshot {
  return {
    laps: over.laps ?? [],
    lapStats: { average: over.average === undefined ? 100 : over.average },
    pit: {
      recommendation: {
        suggestedAdd: 28.4,
        canFinishWithoutStop: false,
        marginLaps: -10.6,
        needsAdditionalStops: false,
        fuelNeeded: 62.4,
        safetyMarginLaps: 0.5,
        assumptions: [],
        missing: [],
        ...over.rec,
      },
      service: {
        pitSvFuel: 20,
        fuelFill: true,
        fastRepair: false,
        tiresRequested: { lf: true, rf: true, lr: true, rr: true },
        repairLeft: 0,
        optRepairLeft: 0,
        ...over.service,
      },
      lastStop: null,
    },
  } as unknown as StrategySnapshot;
}

/** A Storage-shaped map. */
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe('measurePitLoss', () => {
  it('is the in-lap plus the out-lap less two average laps', () => {
    const s = strategy({
      laps: [lap(17, 100), lap(18, 125, ['in_lap']), lap(19, 129.2, ['out_lap']), lap(20, 100)],
    });
    expect(measurePitLoss(s)).toEqual({ seconds: expect.closeTo(54.2, 5), lap: 18 });
  });

  it('uses the newest stop', () => {
    const s = strategy({
      laps: [
        lap(5, 120, ['in_lap']),
        lap(6, 120, ['out_lap']),
        lap(18, 125, ['in_lap']),
        lap(19, 130, ['out_lap']),
      ],
    });
    expect(measurePitLoss(s)?.lap).toBe(18);
  });

  it('has no measurement without an out-lap after the in-lap', () => {
    expect(measurePitLoss(strategy({ laps: [lap(18, 125, ['in_lap'])] }))).toBeNull();
  });

  it('has no measurement without a lap time or the average', () => {
    expect(
      measurePitLoss(strategy({ laps: [lap(18, null, ['in_lap']), lap(19, 130, ['out_lap'])] })),
    ).toBeNull();
    expect(
      measurePitLoss(
        strategy({ laps: [lap(18, 125, ['in_lap']), lap(19, 130, ['out_lap'])], average: null }),
      ),
    ).toBeNull();
  });

  it('has no measurement when the result is not positive', () => {
    expect(
      measurePitLoss(strategy({ laps: [lap(18, 100, ['in_lap']), lap(19, 100, ['out_lap'])] })),
    ).toBeNull();
  });

  it('has no measurement without a strategy', () => {
    expect(measurePitLoss(null)).toBeNull();
  });
});

describe('stored pit loss', () => {
  it('round-trips per track', () => {
    const storage = memory();
    writeStoredLoss('Road Atlanta', { measured: 54.2, measuredLap: 18, manual: null }, storage);
    expect(readStoredLoss('Road Atlanta', storage)).toEqual({
      measured: 54.2,
      measuredLap: 18,
      manual: null,
    });
    expect(readStoredLoss('Spa', storage)).toEqual(NO_STORED_LOSS);
    expect([...storage.data.keys()]).toEqual([pitLossKey('Road Atlanta')]);
  });

  it('reads nothing from bad JSON or wrong types', () => {
    expect(readStoredLoss('t', memory({ [pitLossKey('t')]: '{nope' }))).toEqual(NO_STORED_LOSS);
    expect(readStoredLoss('t', memory({ [pitLossKey('t')]: '{"measured":"54"}' }))).toEqual(
      NO_STORED_LOSS,
    );
  });

  it('carries on when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readStoredLoss('t', broken)).toEqual(NO_STORED_LOSS);
    expect(() => writeStoredLoss('t', NO_STORED_LOSS, broken)).not.toThrow();
  });
});

describe('resolvePitLoss', () => {
  const measured = { seconds: 54.2, lap: 18 };

  it('prefers a value set by hand', () => {
    expect(resolvePitLoss(measured, { measured: 50, measuredLap: 4, manual: 48 })).toEqual({
      seconds: 48,
      source: 'manual',
      lap: null,
    });
  });

  it('uses the measurement now before the stored one', () => {
    expect(resolvePitLoss(measured, { measured: 50, measuredLap: 4, manual: null })).toEqual({
      seconds: 54.2,
      source: 'measured',
      lap: 18,
    });
  });

  it('falls back to the stored measurement', () => {
    expect(resolvePitLoss(null, { measured: 50, measuredLap: 4, manual: null })).toEqual({
      seconds: 50,
      source: 'stored',
      lap: 4,
    });
  });

  it('has no loss without any of them', () => {
    expect(resolvePitLoss(null, NO_STORED_LOSS)).toBeNull();
  });

  it('names the source', () => {
    expect(lossLine({ seconds: 54.24, source: 'measured', lap: 18 })).toBe(
      'Loss 54.2 s · measured lap 18',
    );
    expect(lossLine({ seconds: 50, source: 'manual', lap: null })).toBe(
      'Loss 50.0 s · set by hand',
    );
  });
});

describe('pitRejoin', () => {
  function car(over: Partial<CarState>): CarState {
    return {
      carIdx: 0,
      carNumber: '0',
      driverName: 'D',
      carClassId: 1,
      classPosition: 1,
      position: 1,
      gapToLeader: 0,
      lapDistPct: 0.5,
      lastLapTime: 100,
      bestLapTime: 99,
      estimatedLapTime: 101,
      onPitRoad: false,
      status: 'racing',
      ...over,
    } as CarState;
  }
  const hero = car({ carIdx: 7, classPosition: 3, gapToLeader: 20, lapDistPct: 0.5 });
  const race = (cars: CarState[], h: CarState | null = hero) =>
    ({
      field: Object.fromEntries([...cars, ...(h ? [h] : [])].map((c) => [c.carIdx, c])),
      hero: h as HeroState | null,
    }) as unknown as RaceState;

  it('counts the class cars we would fall behind', () => {
    const r = race([
      car({ carIdx: 1, classPosition: 1, gapToLeader: 0 }),
      car({ carIdx: 2, classPosition: 2, gapToLeader: 10 }),
      car({ carIdx: 3, classPosition: 4, gapToLeader: 40 }),
      car({ carIdx: 4, classPosition: 5, gapToLeader: 60 }),
      car({ carIdx: 5, classPosition: 6, gapToLeader: 90 }),
    ]);
    expect(pitRejoin(r, 50)).toMatchObject({ classPosition: 5, placesLost: 2 });
  });

  it('leaves out other classes and cars that are out or being towed', () => {
    const r = race([
      car({ carIdx: 1, classPosition: 1, gapToLeader: 0 }),
      car({ carIdx: 2, carClassId: 2, classPosition: 1, gapToLeader: 30 }),
      car({ carIdx: 3, classPosition: 4, gapToLeader: 40, status: 'out' }),
      car({ carIdx: 4, classPosition: 5, gapToLeader: 45, status: 'towing' }),
    ]);
    expect(pitRejoin(r, 50)?.classPosition).toBe(2);
  });

  it('keeps the class leader first when no one is close', () => {
    const leader = car({ carIdx: 7, classPosition: 1, gapToLeader: 0 });
    expect(
      pitRejoin(race([car({ carIdx: 2, classPosition: 2, gapToLeader: 80 })], leader), 50),
    ).toMatchObject({
      classPosition: 1,
      placesLost: 0,
    });
  });

  it('finds the cars ahead of and behind the rejoin point, any class, off pit road', () => {
    // Loss 50 s of a 100 s lap: we rejoin half a lap back, at 0.0.
    const r = race([
      car({ carIdx: 9, carNumber: '9', lapDistPct: 0.018 }),
      car({ carIdx: 31, carNumber: '31', carClassId: 2, lapDistPct: 0.994 }),
      car({ carIdx: 40, lapDistPct: 0.005, onPitRoad: true }),
      car({ carIdx: 41, lapDistPct: 0.3 }),
    ]);
    const rejoin = pitRejoin(r, 50)!;
    expect(rejoin.ahead?.car.carIdx).toBe(9);
    expect(rejoin.ahead?.gapS).toBeCloseTo(1.8);
    expect(rejoin.behind?.car.carIdx).toBe(31);
    expect(rejoin.behind?.gapS).toBeCloseTo(-0.6);
  });

  it('has no cars around without a lap time', () => {
    const noLap = car({ ...hero, lastLapTime: 0, bestLapTime: 0, estimatedLapTime: 0 });
    expect(pitRejoin(race([car({ carIdx: 9, lapDistPct: 0.1 })], noLap), 50)).toMatchObject({
      ahead: null,
      behind: null,
    });
  });

  it('has nothing to say without a player car', () => {
    expect(pitRejoin(race([], null), 50)).toBeNull();
  });
});

describe('stop plan text', () => {
  const rec = (over: Partial<PitRecommendation>) => strategy({ rec: over }).pit.recommendation;

  it('says whether we can finish', () => {
    expect(finishLine(rec({ canFinishWithoutStop: true, marginLaps: 1.24 }))).toEqual({
      text: 'Can finish · +1.2 laps',
      tone: 'good',
    });
    expect(finishLine(rec({ canFinishWithoutStop: false, marginLaps: -10.6 }))).toEqual({
      text: "Can't finish without a stop · −10.6 laps",
      tone: 'warn',
    });
    expect(finishLine(rec({ needsAdditionalStops: true }))).toEqual({
      text: 'More than one stop needed',
      tone: 'bad',
    });
    expect(finishLine(rec({ canFinishWithoutStop: null, marginLaps: null }))).toEqual({
      text: 'Finish: —',
      tone: 'neutral',
    });
  });

  it('describes the pit menu', () => {
    expect(menuLine(strategy().pit.service)).toBe('Menu: 20.0 L · LF RF LR RR');
    expect(
      menuLine(
        strategy({
          service: {
            fastRepair: true,
            tiresRequested: { lf: true, rf: false, lr: false, rr: false },
          },
        }).pit.service,
      ),
    ).toBe('Menu: 20.0 L · LF · fast repair');
    expect(
      menuLine(strategy({ service: { pitSvFuel: null, tiresRequested: null } }).pit.service),
    ).toBe('Menu: —');
  });

  it('warns when the menu would not carry out the plan', () => {
    expect(menuCheck(strategy())).toBe('8.4 L short');
    expect(menuCheck(strategy({ service: { fuelFill: false } }))).toBe('Fuel fill off');
    expect(menuCheck(strategy({ service: { pitSvFuel: 28 } }))).toBeNull();
    expect(
      menuCheck(
        strategy({
          rec: { canFinishWithoutStop: true },
          service: { fuelFill: false, pitSvFuel: 40 },
        }),
      ),
    ).toBeNull();
  });

  it('summarises the last stop', () => {
    expect(lastStopLine({ lap: 18, durationS: 54.24, fuelAdded: 62 } as never)).toBe(
      'Lap 18 · 54.2 s on pit road · +62.0 L',
    );
    expect(lastStopLine({ lap: 18, durationS: 54.24, fuelAdded: null } as never)).toBe(
      'Lap 18 · 54.2 s on pit road',
    );
    expect(lastStopLine(null)).toBeNull();
  });
});

describe("the plan's workings", () => {
  const rec = (over: Partial<PitRecommendation>) => strategy({ rec: over }).pit.recommendation;
  const service = (over: Partial<ServiceState>) => strategy({ service: over }).pit.service;

  it('names the tyres asked for by corner', () => {
    expect(tyreCorners({ lf: true, rf: true, lr: true, rr: true })).toBe('LF RF LR RR');
    expect(tyreCorners({ lf: true, rf: false, lr: true, rr: false })).toBe('LF LR');
    expect(tyreCorners({ lf: false, rf: false, lr: false, rr: false })).toBe('no tyres');
    expect(tyreCorners(null)).toBeNull();
  });

  it('gives repair times as m:ss, or seconds under a minute', () => {
    expect(formatRepair(45)).toBe('45 s');
    expect(formatRepair(59.6)).toBe('1:00');
    expect(formatRepair(200)).toBe('3:20');
  });

  it('says what repairs are left, required and optional', () => {
    expect(repairLine(service({ repairLeft: 200, optRepairLeft: 35 }))).toBe(
      'Repairs: 3:20 · +35 s optional',
    );
    expect(repairLine(service({ repairLeft: 45, optRepairLeft: 0 }))).toBe('Repairs: 45 s');
    expect(repairLine(service({ repairLeft: 45, optRepairLeft: null }))).toBe('Repairs: 45 s');
    expect(repairLine(service({ repairLeft: 0, optRepairLeft: 95 }))).toBe(
      'Repairs: none · +1:35 optional',
    );
    expect(repairLine(service({ repairLeft: 0, optRepairLeft: 0 }))).toBe('Repairs: none');
  });

  it('says the repairs are not known when the game is not reporting them, not that there are none', () => {
    expect(repairLine(service({ repairLeft: null, optRepairLeft: null }))).toBe(
      'Repairs: not known',
    );
  });

  describe('with the repair time held while the driver is out of the car', () => {
    const NOW = 1_000_000;
    const held = (over: Partial<HeldRepairView> = {}): HeldRepairView => ({
      leftS: 490,
      optLeftS: 18,
      seenLeftS: 600,
      seenOptLeftS: 18,
      seenAt: NOW - 130_000,
      ...over,
    });
    const gone = service({ repairLeft: null, optRepairLeft: null });

    it('gives the estimate, marked as one, with when the game last reported it', () => {
      expect(repairLine(gone, held(), NOW)).toBe(
        'Repairs: ~8:10 · +18 s optional (estimated, last seen 2:10 ago)',
      );
    });

    it('leaves the optional repair out when none is left', () => {
      expect(repairLine(gone, held({ optLeftS: 0 }), NOW)).toBe(
        'Repairs: ~8:10 (estimated, last seen 2:10 ago)',
      );
    });

    it('says the required repair is done while the optional one runs', () => {
      expect(repairLine(gone, held({ leftS: 0, optLeftS: 13 }), NOW)).toBe(
        'Repairs: required done · +13 s optional (estimated, last seen 2:10 ago)',
      );
    });

    it('says it should be done when the estimate has run out, not that there are none', () => {
      expect(repairLine(gone, held({ leftS: 0, optLeftS: 0, seenAt: NOW - 360_000 }), NOW)).toBe(
        'Repairs: should be done (last seen 6:00 ago)',
      );
    });

    it('leaves the age out without a snapshot time', () => {
      expect(repairLine(gone, held())).toBe('Repairs: ~8:10 · +18 s optional (estimated)');
    });
  });

  it('lists the assumptions as written, then the missing inputs', () => {
    expect(
      workingsOf(
        rec({
          assumptions: ['Safety margin 0.5 lap(s) of fuel'],
          missing: ['fuel level', 'tank capacity'],
        }),
      ),
    ).toEqual({
      items: ['Safety margin 0.5 lap(s) of fuel'],
      missing: ['Missing: fuel level', 'Missing: tank capacity'],
    });
    expect(workingsOf(rec({ assumptions: [], missing: [] }))).toEqual({ items: [], missing: [] });
  });
});

describe('the estimate without in-car fuel', () => {
  const fuel = (over: Partial<FuelAnalysis>): FuelAnalysis =>
    ({
      source: 'estimated',
      perLapSource: 'configured',
      anchor: { kind: 'stop', lap: 172, litres: 75 },
      level: 53.4,
      tankCapacity: 75,
      perLapAverage: 2.4,
      ...over,
    }) as FuelAnalysis;

  it('names a full tank at the stop, the laps since and the set fuel per lap', () => {
    expect(estimateLine(fuel({}))).toBe(
      'Estimated: full tank at the stop on lap 172 · 9 laps × 2.40 L/lap (set)',
    );
  });

  it('names the fill when a stop leaves less than a full tank', () => {
    expect(
      estimateLine(fuel({ anchor: { kind: 'stop', lap: 172, litres: 50 }, level: 47.6 })),
    ).toBe('Estimated: 50.0 L at the stop on lap 172 · 1 lap × 2.40 L/lap (set)');
  });

  it('names the last reading and measured fuel per lap', () => {
    expect(
      estimateLine(
        fuel({
          anchor: { kind: 'reading', lap: 40, litres: 30 },
          level: 25.2,
          perLapSource: 'measured',
        }),
      ),
    ).toBe('Estimated: 30.0 L read on lap 40 · 2 laps × 2.40 L/lap (measured)');
  });

  it('names a full tank at the start', () => {
    expect(estimateLine(fuel({ anchor: { kind: 'start', lap: 0, litres: 75 }, level: 70.2 }))).toBe(
      'Estimated: full tank at the start · 2 laps × 2.40 L/lap (set)',
    );
  });

  it('is nothing for a measured level', () => {
    expect(estimateLine(fuel({ source: 'live' }))).toBeNull();
  });

  it('is nothing without an estimate', () => {
    expect(estimateLine(fuel({ source: 'none', level: null, anchor: null }))).toBeNull();
  });
});

describe('settingsLine', () => {
  it('names the fuel per lap and a full-tank fill', () => {
    expect(settingsLine({ fuelPerLap: 2.4, stopFill: null })).toBe(
      '2.40 L/lap · stops fill the tank',
    );
  });

  it('names a set fill', () => {
    expect(settingsLine({ fuelPerLap: 2.4, stopFill: 50 })).toBe('2.40 L/lap · stops leave 50.0 L');
  });

  it('says when only the fill is set', () => {
    expect(settingsLine({ fuelPerLap: null, stopFill: 50 })).toBe(
      'fuel per lap not set · stops leave 50.0 L',
    );
  });

  it('is nothing when nothing is set', () => {
    expect(settingsLine({ fuelPerLap: null, stopFill: null })).toBeNull();
    expect(settingsLine(null)).toBeNull();
  });
});

describe('menuKnown', () => {
  const unknown = {
    pitSvFuel: null,
    tiresRequested: null,
    fuelFill: null,
    fastRepair: null,
    windshieldTearoff: null,
    repairLeft: null,
    optRepairLeft: null,
  };

  it('is false when every part of the menu is unknown', () => {
    expect(menuKnown(unknown)).toBe(false);
  });

  it('is true when any part is known', () => {
    expect(menuKnown({ ...unknown, pitSvFuel: 20 })).toBe(true);
  });
});
