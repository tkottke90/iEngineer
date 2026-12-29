import type { CarState, RaceState } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { classRows } from './insights-class.utils';

const car = (carIdx: number, o: Partial<CarState> = {}): CarState =>
  ({
    carIdx,
    carNumber: String(carIdx),
    teamName: `Team ${carIdx}`,
    driverName: '',
    carClassId: 1,
    classPosition: carIdx + 1,
    position: carIdx + 1,
    lapCompleted: 10,
    lapDistPct: 0.5,
    lastLapTime: 100,
    bestLapTime: 99,
    estimatedLapTime: 100,
    status: 'racing',
    paceAvg: 100,
    paceLaps: 5,
    driversSeen: 3,
    startPosition: { classPosition: 4, lap: 1 },
    ...o,
  }) as CarState;

function rows(cars: CarState[], session: Partial<RaceState['session']> = {}) {
  const us = car(1);
  return classRows({
    hero: us,
    field: Object.fromEntries([us, ...cars].map((c) => [c.carIdx, c])),
    session: { sessionType: 'Race', lapsRemaining: 500, timeRemaining: null, ...session },
  } as unknown as RaceState);
}
const other = (o: Partial<CarState>, session = {}) =>
  rows([car(0, o)], session).find((r) => r.carIdx === 0)!;

describe('classRows', () => {
  it('lists our class in order with our row marked and blank against ourselves', () => {
    const out = rows([car(0), car(2), car(3, { carClassId: 2 })]);
    expect(out.map((r) => [r.carIdx, r.isUs])).toEqual([
      [0, false],
      [1, true],
      [2, false],
    ]);
    expect(out[1]).toMatchObject({ distance: '—', trend: '—', drivers: '3', places: '+2' });
  });

  it('says when we are catching the car ahead, and how soon', () => {
    // 0.2 laps × 100 s = 20 s, at 0.5 s a lap.
    expect(other({ lapDistPct: 0.7, paceAvg: 100.5 })).toMatchObject({
      distance: '+20.0s',
      trend: 'Catching 0.5 s/lap · ~40 laps',
      tone: 'good',
    });
  });

  it('counts a gap over a lap in laps, both for distance and the catch', () => {
    expect(other({ lapCompleted: 11, lapDistPct: 0.7, paceAvg: 101 })).toMatchObject({
      distance: '+01 Lap',
      trend: 'Catching 1.0 s/lap · ~120 laps',
    });
  });

  it('covers the other three trends', () => {
    expect(other({ lapDistPct: 0.7, paceAvg: 99 }).trend).toBe('Dropping back 1.0 s/lap');
    expect(other({ lapDistPct: 0.3, paceAvg: 99 })).toMatchObject({
      trend: 'They catch us · ~20 laps',
      tone: 'bad',
    });
    expect(other({ lapDistPct: 0.3, paceAvg: 101 }).trend).toBe('Pulling away 1.0 s/lap');
    expect(other({ paceAvg: 100.04 }).trend).toBe('Same pace');
    expect(other({ paceAvg: null })).toMatchObject({ trend: '—', average: '—' });
  });

  it('says when the catch comes after the finish, by laps or by the clock', () => {
    const slow = { lapDistPct: 0.7, paceAvg: 100.5 };
    expect(other(slow, { lapsRemaining: 39 }).trend).toBe('Not before the finish');
    expect(other(slow, { lapsRemaining: null, timeRemaining: 3900 }).trend).toBe(
      'Not before the finish',
    );
  });

  it('labels a start position taken late, and drops race figures outside a race', () => {
    expect(other({ startPosition: { classPosition: 1, lap: 14 } }).places).toBe('0 since L14');
    expect(other({ startPosition: null }).places).toBe('—');
    const practice = other(
      { lapDistPct: 0.7, paceAvg: 100.5 },
      { sessionType: 'Practice', lapsRemaining: 1 },
    );
    expect(practice).toMatchObject({ places: '', trend: 'Catching 0.5 s/lap · ~40 laps' });
  });

  it('gives no distance for a car out of the world, or without a player car', () => {
    expect(other({ status: 'out' })).toMatchObject({ distance: '—', trend: '—' });
    expect(classRows({ hero: null, field: {} } as unknown as RaceState)).toEqual([]);
  });
});
