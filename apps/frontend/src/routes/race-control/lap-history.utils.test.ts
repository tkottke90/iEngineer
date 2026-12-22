import type { LapRecord, SessionLap, SessionLapStint } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import {
  countedLabel,
  formatLitres,
  groupByStint,
  mergeLaps,
  noteOf,
  stintAverages,
  trendText,
} from './lap-history.utils';

const lap = (n: number, over: Partial<SessionLap> = {}): SessionLap => ({
  lap: n,
  lapTime: 125,
  fuelUsed: 3.1,
  validForPace: true,
  validForFuel: true,
  exclusions: [],
  driverId: '900001',
  ...over,
});

const stint = (
  stintNo: number,
  startLap: number | null,
  endLap: number | null,
  driverName = 'Jordan Hayes',
): SessionLapStint => ({ stintNo, driverId: '900001', driverName, startLap, endLap });

const record = (n: number, over: Partial<LapRecord> = {}): LapRecord => ({
  sessionKey: '77:0',
  lap: n,
  lapTime: 124,
  fuelStart: 50,
  fuelEnd: 47,
  fuelUsed: 3,
  validForFuel: true,
  validForPace: true,
  exclusions: [],
  completedAt: 0,
  ...over,
});

const lapsOf = (groups: ReturnType<typeof groupByStint>) =>
  groups.map((g) => [g.stint?.stintNo ?? null, g.laps.map((l) => l.lap)]);

describe('mergeLaps', () => {
  it('lays the live laps over the fetched ones by lap number, oldest first', () => {
    const merged = mergeLaps([lap(1), lap(2)], [record(2), record(3)]);

    expect(merged.map((l) => [l.lap, l.lapTime])).toEqual([
      [1, 125],
      [2, 124],
      [3, 124],
    ]);
  });

  it("keeps the fetched lap's driver, since a live record names none", () => {
    const merged = mergeLaps([lap(2, { driverId: '900002' })], [record(2), record(3)]);

    expect(merged.map((l) => l.driverId)).toEqual(['900002', null]);
  });

  it('gives the fetched laps alone when nothing is live', () => {
    expect(mergeLaps([lap(1)], [])).toEqual([lap(1)]);
  });
});

describe('groupByStint', () => {
  it('puts each lap in its stint, newest stint and newest lap first', () => {
    const groups = groupByStint(
      [stint(1, 1, 3), stint(2, 4, null)],
      [lap(1), lap(2), lap(3), lap(4), lap(5)],
    );

    expect(lapsOf(groups)).toEqual([
      [2, [5, 4]],
      [1, [3, 2, 1]],
    ]);
  });

  it('puts a lap past every stint in the newest one, whose row may lag', () => {
    const groups = groupByStint([stint(1, 1, 3)], [lap(3), lap(4)]);

    expect(lapsOf(groups)).toEqual([[1, [4, 3]]]);
  });

  it('puts a lap before every stint in the oldest one', () => {
    const groups = groupByStint([stint(1, 3, null)], [lap(1), lap(3)]);

    expect(lapsOf(groups)).toEqual([[1, [3, 1]]]);
  });

  it('gives a stint without a start lap no laps', () => {
    const groups = groupByStint(
      [stint(1, 1, 2), stint(2, null, 4), stint(3, 5, null)],
      [lap(2), lap(3), lap(5)],
    );

    expect(lapsOf(groups)).toEqual([
      [3, [5]],
      [1, [3, 2]],
    ]);
  });

  it('keeps the open newest stint before its first lap, and drops other empty ones', () => {
    const groups = groupByStint(
      [stint(1, 1, 2), stint(2, 3, 4), stint(3, 5, null)],
      [lap(1), lap(2)],
    );

    expect(lapsOf(groups)).toEqual([
      [3, []],
      [1, [2, 1]],
    ]);
  });

  it('keeps every lap in one group when no stint says where it starts', () => {
    expect(lapsOf(groupByStint([], [lap(1), lap(2)]))).toEqual([[null, [2, 1]]]);
    expect(lapsOf(groupByStint([stint(1, null, null)], [lap(1)]))).toEqual([[null, [1]]]);
  });

  it('has no groups without laps or stints', () => {
    expect(groupByStint([], [])).toEqual([]);
  });
});

describe('stintAverages', () => {
  it('averages only the laps that count, each for its own figure', () => {
    const averages = stintAverages([
      lap(1, { lapTime: 130, fuelUsed: 2, validForPace: false, validForFuel: false }),
      lap(2, { lapTime: 124, fuelUsed: 3 }),
      lap(3, { lapTime: 126, fuelUsed: 3.2, validForFuel: false }),
      lap(4, { lapTime: 140, fuelUsed: 3.4, validForPace: false }),
    ]);

    expect(averages.lapTime).toBeCloseTo(125);
    expect(averages.fuelPerLap).toBeCloseTo(3.2);
  });

  it('is unknown when no lap counts, or the counted laps have no value', () => {
    expect(stintAverages([lap(1, { validForPace: false, validForFuel: false })])).toEqual({
      lapTime: null,
      fuelPerLap: null,
    });
    expect(stintAverages([lap(1, { lapTime: null, fuelUsed: null })])).toEqual({
      lapTime: null,
      fuelPerLap: null,
    });
  });
});

describe('noteOf', () => {
  it('names every reason in plain words', () => {
    expect(noteOf({ exclusions: ['caution', 'outlier'] })).toBe('caution, outlier');
  });

  it('leaves out pit road beside an in or out lap', () => {
    expect(noteOf({ exclusions: ['in_lap', 'pit_road', 'refuel'] })).toBe('in lap, refuel');
    expect(noteOf({ exclusions: ['pit_road', 'out_lap'] })).toBe('out lap');
  });

  it('keeps pit road on its own', () => {
    expect(noteOf({ exclusions: ['pit_road'] })).toBe('pit road');
  });

  it('is empty for a lap that counts', () => {
    expect(noteOf({ exclusions: [] })).toBe('');
  });
});

describe('countedLabel', () => {
  it.each([
    [true, true, 'counts for pace and fuel'],
    [true, false, 'counts for pace only'],
    [false, true, 'counts for fuel only'],
    [false, false, 'not counted'],
  ])('pace %s, fuel %s → %s', (validForPace, validForFuel, label) => {
    expect(countedLabel({ validForPace, validForFuel })).toBe(label);
  });
});

describe('trendText', () => {
  it('says faster for a negative trend and slower for a positive one', () => {
    expect(trendText(-0.123)).toBe('0.12 s/lap faster');
    expect(trendText(0.3)).toBe('0.30 s/lap slower');
  });

  it('says steady when it rounds to nothing, and unknown without a trend', () => {
    expect(trendText(0.001)).toBe('steady');
    expect(trendText(null)).toBe('—');
  });
});

describe('formatLitres', () => {
  it('gives two places, or the unknown mark', () => {
    expect(formatLitres(3.104)).toBe('3.10');
    expect(formatLitres(null)).toBe('—');
  });
});
