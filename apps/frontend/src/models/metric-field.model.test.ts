import type { ExploreResult, ExploreSeries } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import type { ExploreApi } from '@/services/explore.service';
import type { MetricSummary, SessionTargets } from '@/services/metrics.service';
import { CATALOGUE, SESSIONS } from '@/testing/explore';
import { MetricField } from './metric-field.model';

const FUEL: MetricSummary = {
  id: 12,
  name: 'Fuel per lap',
  slug: 'fuel',
  description: null,
  builtin: false,
  owned: true,
  definition: {
    source: 'laps',
    field: 'fuel_used',
    aggregation: 'avg',
    filter: {},
    window: { kind: 'all' },
  },
};
const PACE: MetricSummary = {
  ...FUEL,
  id: 13,
  name: 'Pace',
  definition: {
    source: 'laps',
    field: 'lap_time',
    aggregation: 'avg',
    filter: { validForPace: true },
    window: { kind: 'all' },
    shape: 'series',
    groupBy: 'lap',
  },
};
const TWO_CLASSES: SessionTargets = {
  cars: [
    { carIdx: 0, carNumber: '10', teamName: null, carClassId: 1, carClassName: 'GT3' },
    { carIdx: 2, carNumber: '7', teamName: 'Apex', carClassId: 1, carClassName: 'GT3' },
    { carIdx: 5, carNumber: '50', teamName: null, carClassId: 2, carClassName: 'GTP' },
  ],
  drivers: [
    { driverId: 'ann', driverName: 'Ann', carIdxs: [2] },
    { driverId: 'bo', driverName: 'Bo', carIdxs: [5] },
  ],
  yourCar: 2,
};
const base = {
  cut: {},
  carDataLimited: false,
  unresolved: [],
  live: true,
  versions: { '902:0': { laps: 1 } },
  sessions: ['902:0'],
  ms: 3,
};
const car = (id: number, label = `#${id}`) => ({
  dimension: 'car' as const,
  id: String(id),
  label,
});
const ROWS: ExploreResult = {
  ...base,
  shape: 'rows',
  rows: [
    { groups: [car(0)], value: 2.4, samples: 5 },
    { groups: [car(5)], value: null, samples: 0 },
    { groups: [car(2)], value: 2.1, samples: 5 },
  ],
};
const line = (id: number, ys: (number | null)[]): ExploreSeries => ({
  groups: [car(id)],
  carIdx: id,
  points: ys.map((y, i) => ({ x: i + 1, y })),
});
const SERIES: ExploreResult = {
  ...base,
  shape: 'series',
  series: [line(0, [91, 90]), line(5, [80, null])],
};

const make = (
  run = vi.fn().mockResolvedValue(ROWS),
  over: { metric?: MetricSummary; targets?: unknown; get?: ReturnType<typeof vi.fn> } = {},
) => {
  const api = {
    catalogue: vi.fn().mockResolvedValue(CATALOGUE),
    sessions: vi.fn().mockResolvedValue(SESSIONS),
    run,
    cars: vi.fn().mockResolvedValue([]),
  } as unknown as ExploreApi;
  const metrics = {
    get: over.get ?? vi.fn().mockResolvedValue(over.metric ?? FUEL),
    sessions: vi.fn().mockResolvedValue({ sessions: SESSIONS, live: '902:0' }),
    targets:
      over.targets instanceof Function
        ? over.targets
        : vi.fn().mockResolvedValue(over.targets ?? TWO_CLASSES),
  };
  return { run, metrics, field: new MetricField(api, metrics as never) };
};

describe('MetricField', () => {
  it("runs a value metric grouped by car, within the followed car's class", async () => {
    const { run, field } = make();
    await field.load(12);
    expect(run.mock.calls[0][0]).toMatchObject({
      source: 'laps',
      field: 'fuel_used',
      sessions: ['902:0'],
      groupBy: ['car'],
      filter: { carClass: 1 },
    });
    expect(run.mock.calls[0][0]).not.toHaveProperty('axis');
  });

  it('compares every class when there is one, or when asked', async () => {
    const one = make(undefined, {
      targets: { ...TWO_CLASSES, cars: TWO_CLASSES.cars.slice(0, 2) },
    });
    await one.field.load(12);
    expect(one.run.mock.calls[0][0].filter).not.toHaveProperty('carClass');

    const { run, field } = make();
    await field.load(12, { carClass: null });
    expect(run.mock.calls[0][0].filter).not.toHaveProperty('carClass');
  });

  it('groups by driver and follows the picked car', async () => {
    const { run, field } = make();
    await field.load(12, { session: '902:0', target: { car: 5 }, by: 'driver' });
    expect(field.followedCar.value).toBe(5);
    expect(run.mock.calls[0][0]).toMatchObject({ groupBy: ['driver'], filter: { carClass: 2 } });
  });

  it("follows a picked driver's car, else the caller's", async () => {
    const { field } = make();
    await field.load(12, { session: '902:0', target: { driver: 'bo' } });
    expect(field.followedCar.value).toBe(5);
    await field.choose('902:0', 'mine');
    expect(field.followedCar.value).toBe(2);
  });

  it('ranks the field lowest first with no data last, and flips', async () => {
    const { field } = make();
    await field.load(12);
    expect(field.tableRows.value.map((r) => [r.groups[0].id, r.value, r.followed])).toEqual([
      ['2', 2.1, true],
      ['0', 2.4, false],
      ['5', null, false],
    ]);
    field.ascending.value = false;
    expect(field.tableRows.value.map((r) => r.groups[0].id)).toEqual(['0', '2', '5']);
  });

  it("adds the followed car's line when the field's lines left it out", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(SERIES)
      .mockResolvedValueOnce({ ...base, shape: 'series', series: [line(2, [92, 91])] });
    const { field } = make(run, { metric: PACE });
    await field.load(13);
    expect(run.mock.calls[1][0]).toMatchObject({ axis: 'lap', filter: { cars: [2] } });
    expect(field.lines.value.map((l) => l.carIdx)).toEqual([0, 5, 2]);
  });

  it('asks for no extra line when the followed car is drawn', async () => {
    const run = vi.fn().mockResolvedValue({ ...base, shape: 'series', series: [line(2, [92])] });
    const { field } = make(run, { metric: PACE });
    await field.load(13);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("ranks a series by each line's latest point", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(SERIES)
      .mockResolvedValueOnce({ ...base, shape: 'series', series: [] });
    const { field } = make(run, { metric: PACE });
    await field.load(13);
    expect(field.tableRows.value.map((r) => [r.groups[0].id, r.x, r.value])).toEqual([
      ['5', 1, 80],
      ['0', 2, 90],
    ]);
  });

  it('says a metric that is gone is not found', async () => {
    const { field } = make(undefined, { get: vi.fn().mockRejectedValue(new ApiError(404, 'x')) });
    await field.load(99);
    expect(field.notFound.value).toBe(true);
  });

  it('opens the newest session when the linked one is not the caller’s', async () => {
    const { field } = make();
    await field.load(12, { session: 'gone:0', target: { car: 5 } });
    expect(field.sessionError.value).toBe(true);
    expect(field.session.value).toBe('902:0');
    expect(field.target.value).toBe('mine');
  });

  it('opens another session when its cars cannot be read for the caller', async () => {
    const targets = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(404, 'x'))
      .mockResolvedValue(TWO_CLASSES);
    const { field } = make(undefined, { targets });
    await field.load(12, { session: '902:0' });
    expect(field.sessionError.value).toBe(true);
    expect(field.session.value).toBe('901:0');
  });
});
