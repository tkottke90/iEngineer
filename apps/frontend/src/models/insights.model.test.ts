import type { ExploreResult, LiveScope } from '@iracing-engineer/types';
import { effect } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import type { ExploreApi } from '@/services/explore.service';
import type { MetricSummary } from '@/services/metrics.service';
import { CATALOGUE, SESSIONS } from '@/testing/explore';
import {
  DEFAULT_PINNED,
  InsightsModel,
  PRESET_TABS,
  STORAGE_KEY,
  queryFor,
  type TabId,
} from './insights.model';

const SCOPE: LiveScope = { sessionKey: '902:0', carIdx: 7, isAdmin: false };
const VALUE: ExploreResult = {
  shape: 'value',
  value: 2.3,
  samples: 4,
  cut: {},
  carDataLimited: false,
  unresolved: [],
  live: true,
  versions: { '902:0': { laps: 1 } },
  sessions: ['902:0'],
  ms: 3,
};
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
  slug: 'pace',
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
const BUILTIN: MetricSummary = { ...FUEL, id: 1, name: 'Best lap', builtin: true, owned: false };

const store = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: vi.fn((k: string) => data[k] ?? null),
    setItem: vi.fn((k: string, v: string) => {
      data[k] = v;
    }),
  };
};
const api = (run = vi.fn().mockResolvedValue(VALUE)) =>
  ({
    catalogue: vi.fn().mockResolvedValue(CATALOGUE),
    sessions: vi.fn().mockResolvedValue(SESSIONS),
    run,
    cars: vi.fn().mockResolvedValue([]),
  }) as unknown as ExploreApi;
const metrics = (list = vi.fn().mockResolvedValue([FUEL, PACE, BUILTIN])) => ({ list });
const flush = () => new Promise((r) => setTimeout(r, 0));
const saved = (s: ReturnType<typeof store>) => JSON.parse(s.data[STORAGE_KEY]);

describe('queryFor', () => {
  it('gives a preset for the live session, its picks around the followed car', () => {
    const q = queryFor(PRESET_TABS[0].id, SCOPE, null)!;
    expect(q).toMatchObject({
      source: 'car_samples',
      field: 'gap_ahead',
      sessions: ['902:0'],
      relativeTo: 7,
    });
    expect(q.filter.cars).toEqual(['player']);
  });

  it('gives a saved series for the followed car', () => {
    expect(queryFor('metric:13', SCOPE, [PACE])).toMatchObject({
      source: 'laps',
      axis: 'lap',
      sessions: ['902:0'],
      filter: { validForPace: true, cars: ['player'] },
      relativeTo: 7,
    });
  });

  it('gives a saved value with no axis', () => {
    const q = queryFor('metric:12', SCOPE, [FUEL])!;
    expect(q.axis).toBeUndefined();
    expect(q.filter.cars).toEqual(['player']);
  });

  it("works around the user's own car when no car is followed", () => {
    expect(queryFor(PRESET_TABS[0].id, { ...SCOPE, carIdx: null }, null)).not.toHaveProperty(
      'relativeTo',
    );
  });

  it('gives nothing for a metric not loaded or gone', () => {
    expect(queryFor('metric:13', SCOPE, null)).toBeNull();
    expect(queryFor('metric:99', SCOPE, [FUEL])).toBeNull();
  });
});

describe('InsightsModel tabs', () => {
  it('pins the five Live race presets, the first open, by default', () => {
    const m = new InsightsModel(api(), metrics(), store());
    expect(m.pinned.value).toEqual(DEFAULT_PINNED);
    expect(m.pinned.value).toHaveLength(5);
    expect(m.open.value).toBe(DEFAULT_PINNED[0]);
    expect(m.labelOf(DEFAULT_PINNED[0])).toEqual({
      label: 'Gap ahead',
      title: 'Gap to the car ahead',
    });
  });

  it('restores the pinned tabs and the open one, dropping what it does not know', () => {
    const s = store({
      [STORAGE_KEY]: JSON.stringify({
        pinned: ['preset:Position battle', 'preset:Nope', 'metric:12', 'metric:x', 5],
        open: 'metric:12',
      }),
    });
    const m = new InsightsModel(api(), metrics(), s);
    expect(m.pinned.value).toEqual(['preset:Position battle', 'metric:12']);
    expect(m.open.value).toBe('metric:12');
  });

  it('falls back to the defaults on an empty or broken record, and opens a pinned tab', () => {
    expect(
      new InsightsModel(api(), metrics(), store({ [STORAGE_KEY]: '{"pinned":[]}' })).pinned.value,
    ).toEqual(DEFAULT_PINNED);
    expect(
      new InsightsModel(api(), metrics(), store({ [STORAGE_KEY]: 'not json' })).pinned.value,
    ).toEqual(DEFAULT_PINNED);
    const m = new InsightsModel(
      api(),
      metrics(),
      store({ [STORAGE_KEY]: '{"pinned":["metric:12"],"open":"preset:Driver pace"}' }),
    );
    expect(m.open.value).toBe('metric:12');
  });

  it('works without storage, and with a storage that throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const m = new InsightsModel(api(), metrics(), throwing);
    m.unpin(DEFAULT_PINNED[1]);
    expect(m.pinned.value).toHaveLength(4);
    expect(new InsightsModel(api(), metrics(), null).pinned.value).toEqual(DEFAULT_PINNED);
  });

  it('pins at the end, unpins, and remembers', () => {
    const s = store();
    const m = new InsightsModel(api(), metrics(), s);
    m.pin('metric:12');
    m.unpin('preset:Position battle');
    expect(m.pinned.value.at(-1)).toBe('metric:12');
    expect(saved(s).pinned).toEqual(m.pinned.value);
    expect(saved(s).pinned).not.toContain('preset:Position battle');
  });

  it('keeps the last tab, and opens the first when the open one is unpinned', () => {
    const m = new InsightsModel(
      api(),
      metrics(),
      store({
        [STORAGE_KEY]:
          '{"pinned":["preset:Battle x","preset:Driver pace","metric:12"],"open":"metric:12"}',
      }),
    );
    m.unpin('metric:12');
    expect(m.open.value).toBe('preset:Driver pace');
    m.unpin('preset:Driver pace');
    expect(m.pinned.value).toEqual(['preset:Driver pace']);
  });

  it('opens only a pinned tab, and remembers it', () => {
    const s = store();
    const m = new InsightsModel(api(), metrics(), s);
    m.choose('metric:12');
    expect(m.open.value).toBe(DEFAULT_PINNED[0]);
    m.choose(DEFAULT_PINNED[2]);
    expect(saved(s).open).toBe(DEFAULT_PINNED[2]);
  });
});

describe('InsightsModel saved metrics', () => {
  it("keeps the user's own metrics and drops a pinned one that is gone", async () => {
    const s = store({
      [STORAGE_KEY]: JSON.stringify({ pinned: ['metric:12', 'metric:99'], open: 'metric:99' }),
    });
    const m = new InsightsModel(api(), metrics(), s);
    await m.loadMine();
    expect(m.mine.value?.map((x) => x.id)).toEqual([12, 13]);
    expect(m.pinned.value).toEqual(['metric:12']);
    expect(m.open.value).toBe('metric:12');
    expect(m.labelOf('metric:12').label).toBe('Fuel per lap');
  });

  it('keeps the pinned tabs and says so when the metrics do not load', async () => {
    const s = store({ [STORAGE_KEY]: JSON.stringify({ pinned: ['metric:12'] }) });
    const m = new InsightsModel(api(), metrics(vi.fn().mockRejectedValue(new Error('down'))), s);
    await m.loadMine();
    expect(m.mineError.value).toBe(true);
    expect(m.pinned.value).toEqual(['metric:12']);
  });
});

describe('InsightsModel sync', () => {
  const live = (m: InsightsModel) => effect(() => m.sync());

  it('runs nothing while the drawer is shut', async () => {
    const run = vi.fn().mockResolvedValue(VALUE);
    const m = new InsightsModel(api(run), metrics(), store());
    m.scope.value = SCOPE;
    const stop = live(m);
    await flush();
    expect(run).not.toHaveBeenCalled();
    stop();
  });

  it('runs the open tab once opened, and again on a change of tab or followed car only', async () => {
    const run = vi.fn().mockResolvedValue(VALUE);
    const m = new InsightsModel(api(run), metrics(), store());
    m.scope.value = SCOPE;
    const stop = live(m);
    m.active.value = true;
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toMatchObject({ relativeTo: 7 });

    m.scope.value = { ...SCOPE };
    await flush();
    expect(run).toHaveBeenCalledTimes(1);

    m.scope.value = { ...SCOPE, carIdx: 0 };
    await flush();
    expect(run.mock.calls[1][0]).toMatchObject({ relativeTo: 0 });

    m.choose(DEFAULT_PINNED[2] as TabId);
    await flush();
    expect(run).toHaveBeenCalledTimes(3);
    stop();
  });

  it('runs a pinned saved metric once the metrics load', async () => {
    const run = vi.fn().mockResolvedValue(VALUE);
    const m = new InsightsModel(
      api(run),
      metrics(),
      store({ [STORAGE_KEY]: '{"pinned":["metric:12"]}' }),
    );
    m.scope.value = SCOPE;
    const stop = live(m);
    m.active.value = true;
    await flush();
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toMatchObject({
      field: 'fuel_used',
      filter: { cars: ['player'] },
    });
    stop();
  });

  it('runs nothing without a live session', async () => {
    const run = vi.fn().mockResolvedValue(VALUE);
    const m = new InsightsModel(api(run), metrics(), store());
    const stop = live(m);
    m.active.value = true;
    await flush();
    expect(run).not.toHaveBeenCalled();
    stop();
  });
});
