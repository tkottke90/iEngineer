import type { CarState, HeroState, RaceState } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import {
  aroundUs,
  aroundView,
  formatSigned,
  gapText,
  hasMultipleClasses,
  isTrouble,
  lapTag,
  referenceLapTime,
  rowScrollTop,
  standings,
  standingView,
  statusTone,
  stripDots,
  troubleCars,
} from './spotter-view.utils';

function car(over: Partial<CarState>): CarState {
  return {
    carIdx: 0,
    carNumber: '0',
    driverName: 'Driver',
    carClassId: 1,
    position: 1,
    classPosition: 1,
    lapCompleted: 10,
    lapDistPct: 0.5,
    gapToLeader: 0,
    lastLapTime: 100,
    bestLapTime: 99,
    estimatedLapTime: 101,
    onPitRoad: false,
    status: 'racing',
    ...over,
  } as CarState;
}

function race(cars: CarState[], heroIdx: number | null): RaceState {
  const field = Object.fromEntries(cars.map((c) => [c.carIdx, c]));
  const hero = heroIdx === null ? null : ({ ...field[heroIdx] } as HeroState);
  return {
    session: null,
    field,
    hero,
    signals: { activeBattles: [], pitWindowOpen: false },
  } as unknown as RaceState;
}

describe('isTrouble', () => {
  it('is true for off track, stopped, slow and towing only', () => {
    expect(
      ['off_track', 'stopped', 'slow', 'towing'].map((s) => isTrouble(s as CarState['status'])),
    ).toEqual([true, true, true, true]);
    expect(['racing', 'pit', 'out'].map((s) => isTrouble(s as CarState['status']))).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe('referenceLapTime', () => {
  it('prefers the last lap, then the best, then the estimate', () => {
    expect(referenceLapTime(car({ lastLapTime: 100 }))).toBe(100);
    expect(referenceLapTime(car({ lastLapTime: 0, bestLapTime: 99 }))).toBe(99);
    expect(referenceLapTime(car({ lastLapTime: 0, bestLapTime: 0, estimatedLapTime: 101 }))).toBe(
      101,
    );
    expect(
      referenceLapTime(car({ lastLapTime: 0, bestLapTime: 0, estimatedLapTime: 0 })),
    ).toBeNull();
  });
});

describe('aroundUs', () => {
  const hero = car({ carIdx: 7, carNumber: '7', lapDistPct: 0.5 });

  it('lists cars ahead farthest first, then us, then cars behind nearest first', () => {
    const r = race(
      [
        hero,
        car({ carIdx: 1, lapDistPct: 0.52 }),
        car({ carIdx: 2, lapDistPct: 0.6 }),
        car({ carIdx: 3, lapDistPct: 0.49 }),
        car({ carIdx: 4, lapDistPct: 0.3 }),
      ],
      7,
    );
    expect(aroundUs(r).map((row) => row.car.carIdx)).toEqual([2, 1, 7, 3, 4]);
  });

  it('wraps around start/finish', () => {
    const r = race(
      [
        car({ carIdx: 7, lapDistPct: 0.98 }),
        car({ carIdx: 1, lapDistPct: 0.02 }),
        car({ carIdx: 2, lapDistPct: 0.9 }),
      ],
      7,
    );
    const rows = aroundUs(r);
    expect(rows.map((row) => row.car.carIdx)).toEqual([1, 7, 2]);
    expect(rows[0].gapS).toBeCloseTo(4);
  });

  it('keeps 5 each side', () => {
    const cars = [
      hero,
      ...Array.from({ length: 14 }, (_, i) => car({ carIdx: i + 10, lapDistPct: (i + 1) * 0.06 })),
    ];
    const rows = aroundUs(race(cars, 7));
    expect(rows).toHaveLength(11);
    expect(rows[5].isUs).toBe(true);
  });

  it('gives the gap in seconds from our reference lap, + ahead and − behind', () => {
    const r = race(
      [hero, car({ carIdx: 1, lapDistPct: 0.516 }), car({ carIdx: 2, lapDistPct: 0.491 })],
      7,
    );
    const [ahead, , behind] = aroundUs(r);
    expect(ahead.gapS).toBeCloseTo(1.6);
    expect(behind.gapS).toBeCloseTo(-0.9);
  });

  it('has no gap without a lap time', () => {
    const slowHero = car({ ...hero, lastLapTime: 0, bestLapTime: 0, estimatedLapTime: 0 });
    expect(aroundUs(race([slowHero, car({ carIdx: 1, lapDistPct: 0.6 })], 7))[0].gapS).toBeNull();
  });

  it('counts laps up and down beyond the on-track position', () => {
    const r = race(
      [
        hero,
        car({ carIdx: 1, lapDistPct: 0.45, lapCompleted: 11 }),
        car({ carIdx: 2, lapDistPct: 0.55, lapCompleted: 9 }),
        car({ carIdx: 3, lapDistPct: 0.6, lapCompleted: 12 }),
      ],
      7,
    );
    const laps = Object.fromEntries(aroundUs(r).map((row) => [row.car.carIdx, row.laps]));
    expect(laps).toEqual({ 1: 1, 2: -1, 3: 2, 7: 0 });
  });

  it('leaves out cars that are out of the world or being towed', () => {
    const r = race(
      [
        hero,
        car({ carIdx: 1, lapDistPct: 0.6, status: 'out' }),
        car({ carIdx: 2, lapDistPct: 0.4, status: 'towing' }),
      ],
      7,
    );
    expect(aroundUs(r).map((row) => row.car.carIdx)).toEqual([7]);
  });

  it('is empty without a player car', () => {
    expect(aroundUs(race([hero], null))).toEqual([]);
  });
});

describe('lapTag', () => {
  it('marks laps up and down', () => {
    expect([lapTag(1), lapTag(-2), lapTag(0)]).toEqual(['+1L', '−2L', '']);
  });
});

describe('gapText', () => {
  it('is the difference in time behind the leader', () => {
    expect(gapText(car({ gapToLeader: 10 }), car({ gapToLeader: 11.44 }))).toBe('+1.4');
  });

  it('is laps when the trailing car is a lap or more down', () => {
    expect(
      gapText(
        car({ lapCompleted: 10, lapDistPct: 0.6 }),
        car({ lapCompleted: 9, lapDistPct: 0.5 }),
      ),
    ).toBe('+1L');
  });
});

describe('standings', () => {
  const cars = [
    car({
      carIdx: 7,
      carNumber: '7',
      classPosition: 2,
      position: 3,
      gapToLeader: 20,
      bestLapTime: 99.5,
    }),
    car({
      carIdx: 12,
      carNumber: '12',
      classPosition: 1,
      position: 1,
      gapToLeader: 18.6,
      bestLapTime: 99.2,
    }),
    car({
      carIdx: 88,
      carNumber: '88',
      classPosition: 3,
      position: 4,
      gapToLeader: 20.6,
      bestLapTime: 99.9,
    }),
    car({
      carIdx: 31,
      carNumber: '31',
      carClassId: 2,
      classPosition: 1,
      position: 2,
      gapToLeader: 19,
      bestLapTime: 98,
    }),
    car({ carIdx: 5, carNumber: '5', classPosition: 0, position: 0, bestLapTime: 0 }),
    car({ carIdx: 3, carNumber: '3', classPosition: 0, position: 0, bestLapTime: 0 }),
  ];

  it('lists our class by class position, unclassified last by car number', () => {
    expect(standings(race(cars, 7), 'class').map((r) => r.car.carIdx)).toEqual([12, 7, 88, 3, 5]);
  });

  it('lists every car by position when asked for all', () => {
    expect(standings(race(cars, 7), 'all').map((r) => r.car.carIdx)).toEqual([12, 31, 7, 88, 3, 5]);
  });

  it('lists every car without a player car, whatever the scope', () => {
    expect(standings(race(cars, null), 'class')).toHaveLength(6);
  });

  it('gives the gap to the first car and the interval to the car above', () => {
    const rows = standings(race(cars, 7), 'class');
    expect(rows.map((r) => [r.gap, r.interval])).toEqual([
      ['', ''],
      ['+1.4', '+1.4'],
      ['+2.0', '+0.6'],
      ['', ''],
      ['', ''],
    ]);
  });

  it('marks our row and the fastest best lap in the list', () => {
    const rows = standings(race(cars, 7), 'class');
    expect(rows.find((r) => r.isUs)?.car.carIdx).toBe(7);
    expect(rows.filter((r) => r.fastest).map((r) => r.car.carIdx)).toEqual([12]);
  });
});

describe('hasMultipleClasses', () => {
  it('is true only when cars in the world span classes', () => {
    expect(
      hasMultipleClasses(race([car({ carIdx: 1 }), car({ carIdx: 2, carClassId: 2 })], null)),
    ).toBe(true);
    expect(
      hasMultipleClasses(
        race([car({ carIdx: 1 }), car({ carIdx: 2, carClassId: 2, status: 'out' })], null),
      ),
    ).toBe(false);
  });
});

describe('troubleCars', () => {
  it('lists the cars in trouble across the field in race order', () => {
    const r = race(
      [
        car({ carIdx: 1, position: 5, status: 'stopped' }),
        car({ carIdx: 2, position: 2, status: 'off_track', carClassId: 2 }),
        car({ carIdx: 3, position: 1, status: 'pit' }),
      ],
      null,
    );
    expect(troubleCars(r).map((c) => c.carIdx)).toEqual([2, 1]);
  });
});

describe('stripDots', () => {
  it('places each car in the world by lap position with its kind', () => {
    const r = race(
      [
        car({ carIdx: 7, lapDistPct: 0.3 }),
        car({ carIdx: 1, lapDistPct: 0.4 }),
        car({ carIdx: 2, lapDistPct: 0.5, carClassId: 2 }),
        car({ carIdx: 3, lapDistPct: 0.6, status: 'pit', onPitRoad: true }),
        car({ carIdx: 4, lapDistPct: 0.7, status: 'stopped' }),
        car({ carIdx: 5, lapDistPct: 0.8, status: 'out' }),
        car({ carIdx: 6, lapDistPct: 0.9, status: 'towing' }),
      ],
      7,
    );
    expect(stripDots(r)).toEqual([
      { carIdx: 1, x: 0.4, left: '40%', kind: 'class' },
      { carIdx: 2, x: 0.5, left: '50%', kind: 'other' },
      { carIdx: 3, x: 0.6, left: '60%', kind: 'pit' },
      { carIdx: 4, x: 0.7, left: '70%', kind: 'trouble' },
      { carIdx: 7, x: 0.3, left: '30%', kind: 'us' },
    ]);
  });
});

describe('stripDots left', () => {
  const leftOf = (lapDistPct: number) =>
    stripDots(race([car({ carIdx: 7, lapDistPct })], 7))[0].left;

  it('rounds the position to 0.1%', () => {
    expect(leftOf(0.12345)).toBe('12.3%');
  });

  it('keeps the same value for a move under half of 0.1%', () => {
    expect(leftOf(0.5001)).toBe(leftOf(0.5003));
  });

  it('changes once the car has moved 0.1%', () => {
    expect(leftOf(0.501)).not.toBe(leftOf(0.502));
  });
});

describe('statusTone', () => {
  it.each([
    ['off_track', 'trouble'],
    ['stopped', 'trouble'],
    ['slow', 'trouble'],
    ['towing', 'trouble'],
    ['pit', 'pit'],
    ['out', 'muted'],
    ['racing', 'muted'],
  ] as const)('reads %s as %s', (status, tone) => {
    expect(statusTone(status)).toBe(tone);
  });
});

describe('formatSigned', () => {
  it('signs seconds to one decimal', () => {
    expect(formatSigned(12.24)).toBe('+12.2');
    expect(formatSigned(-2)).toBe('−2.0');
  });

  it('is a dash when unknown', () => {
    expect(formatSigned(null)).toBe('—');
  });
});

describe('standingView', () => {
  const row = (
    over: Partial<CarState> = {},
    extra: Partial<Parameters<typeof standingView>[0]> = {},
  ) =>
    standingView({
      car: car({ carIdx: 12, carNumber: '12', driverName: 'Hansen', pitStops: 2, ...over }),
      isUs: false,
      position: 3,
      gap: '+1.4',
      interval: '+0.6',
      fastest: false,
      ...extra,
    });

  it('shows the position, car, gaps, lap times and pit stops', () => {
    expect(row({ lastLapTime: 102.3, bestLapTime: 101.9 })).toMatchObject({
      carIdx: 12,
      position: 'P3',
      carNumber: '12',
      driver: 'Hansen',
      gap: '+1.4',
      interval: '+0.6',
      last: '1:42.3',
      best: '1:41.9',
      pits: 2,
    });
  });

  it('shows a dash for an unclassified car and for unknown lap times', () => {
    expect(row({ lastLapTime: 0, bestLapTime: -1 }, { position: 0 })).toMatchObject({
      position: '—',
      last: '—',
      best: '—',
    });
  });

  it('carries us and the fastest lap', () => {
    expect(row({}, { isUs: true, fastest: true })).toMatchObject({ isUs: true, fastest: true });
  });

  it('marks a car in trouble, with its status in red', () => {
    expect(row({ status: 'off_track' })).toMatchObject({
      trouble: true,
      status: 'OFF',
      statusTone: 'trouble',
    });
  });

  it('shows the pits in amber and no status while racing', () => {
    expect(row({ status: 'pit' })).toMatchObject({
      trouble: false,
      status: 'PIT',
      statusTone: 'pit',
    });
    expect(row({ status: 'racing' })).toMatchObject({ status: '', statusTone: 'muted' });
  });
});

describe('aroundView', () => {
  const hero = car({ carIdx: 7, carClassId: 1 }) as HeroState;
  const view = (over: Partial<CarState>, extra: Partial<Parameters<typeof aroundView>[0]> = {}) =>
    aroundView(
      {
        car: car({ carIdx: 31, carNumber: '31', driverName: 'Kato', ...over }),
        isUs: false,
        gapS: 12.24,
        laps: 0,
        ...extra,
      },
      hero,
    );

  it('shows a car of our class by class position, with its signed gap', () => {
    expect(view({ classPosition: 2, position: 5 })).toMatchObject({
      position: 'P2',
      positionLabel: 'Class position',
      otherClass: false,
      carNumber: '31',
      name: 'Kato',
      gap: '+12.2',
      lapTag: '',
    });
  });

  it("shows another class's car by overall position", () => {
    expect(view({ carClassId: 2, classPosition: 1, position: 4 })).toMatchObject({
      position: 'P4',
      positionLabel: 'Other class, overall position',
      otherClass: true,
    });
  });

  it('shows an unknown position and gap as dashes', () => {
    expect(view({ classPosition: 0 }, { gapS: null })).toMatchObject({ position: 'P—', gap: '—' });
  });

  it('tags laps up and down', () => {
    expect(view({}, { laps: 1 }).lapTag).toBe('+1L');
    expect(view({}, { laps: -2 }).lapTag).toBe('−2L');
  });

  it('names our row Us, with no gap', () => {
    expect(view({ carIdx: 7 }, { isUs: true, gapS: 0 })).toMatchObject({
      name: 'Us',
      gap: '',
      isUs: true,
    });
  });

  it('carries the status and its tone', () => {
    expect(view({ status: 'pit' })).toMatchObject({ status: 'PIT', statusTone: 'pit' });
  });
});

describe('rowScrollTop', () => {
  const list = { clientHeight: 200, scrollHeight: 1000 };

  it('centres the row in the list', () => {
    expect(rowScrollTop(list, { offsetTop: 500, offsetHeight: 20 })).toBe(410);
  });

  it('stays at the top for a row near the top', () => {
    expect(rowScrollTop(list, { offsetTop: 40, offsetHeight: 20 })).toBe(0);
  });

  it('stops at the bottom for a row near the bottom', () => {
    expect(rowScrollTop(list, { offsetTop: 980, offsetHeight: 20 })).toBe(800);
  });

  it('does not scroll a list that holds all its rows', () => {
    expect(
      rowScrollTop({ clientHeight: 400, scrollHeight: 400 }, { offsetTop: 300, offsetHeight: 20 }),
    ).toBe(0);
  });
});
