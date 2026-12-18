import type { ExploreResult } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_QUERY } from '@/routes/data-explorer/explore-query.utils';
import type { ExploreApi } from '@/services/explore.service';
import type { MetricsApi, MetricSummary } from '@/services/metrics.service';
import { ApiError } from '@/services/api';
import { CATALOGUE, SESSIONS } from '@/testing/explore';
import { ExploreModel, exploreError } from './explore-query.model';

const VALUE: ExploreResult = {
  shape: 'value',
  value: 90,
  samples: 3,
  cut: {},
  carDataLimited: false,
  unresolved: [],
  live: false,
  versions: {},
  sessions: ['902:0'],
  ms: 12,
};

const api = (over: Partial<Record<keyof ExploreApi, ReturnType<typeof vi.fn>>> = {}): ExploreApi =>
  ({
    catalogue: vi.fn().mockResolvedValue(CATALOGUE),
    sessions: vi.fn().mockResolvedValue(SESSIONS),
    run: vi.fn().mockResolvedValue(VALUE),
    ...over,
  }) as unknown as ExploreApi;

describe('exploreError', () => {
  it("gives the server's message", () => {
    expect(exploreError(new ApiError(400, 'x', 'invalid', 'The query is not valid'))).toBe(
      'The query is not valid',
    );
  });

  it('names a timeout without a message', () => {
    expect(exploreError(new ApiError(504, 'x'))).toBe('The query took too long');
  });

  it('names anything else as unreachable', () => {
    expect(exploreError(new TypeError('fetch failed'))).toBe("Couldn't reach the server");
  });
});

describe('ExploreModel', () => {
  it('loads the catalogue and the sessions', async () => {
    const model = new ExploreModel(api());
    await model.load();
    expect(model.catalogue.value).toEqual(CATALOGUE);
    expect(model.sessions.value).toEqual(SESSIONS);
  });

  it('says why loading failed', async () => {
    const model = new ExploreModel(
      api({ catalogue: vi.fn().mockRejectedValue(new ApiError(503, 'x', null, 'Down')) }),
    );
    await model.load();
    expect(model.loadError.value).toBe('Down');
  });

  it('is running until the answer comes, then ready with the result and the query it answers', async () => {
    let resolve!: (r: ExploreResult) => void;
    const model = new ExploreModel(
      api({ run: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) }),
    );
    const done = model.run(DEFAULT_QUERY);
    expect(model.status.value).toBe('running');

    resolve(VALUE);
    await done;
    expect(model.status.value).toBe('ready');
    expect(model.result.value).toEqual(VALUE);
    expect(model.ran.value).toEqual(DEFAULT_QUERY);
  });

  it('keeps the previous result and says what went wrong when a run fails', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(VALUE)
      .mockRejectedValueOnce(new ApiError(400, 'x', 'invalid', 'Bad query'));
    const model = new ExploreModel(api({ run }));
    await model.run(DEFAULT_QUERY);
    await model.run(DEFAULT_QUERY);
    expect(model.status.value).toBe('error');
    expect(model.error.value).toBe('Bad query');
    expect(model.result.value).toEqual(VALUE);
  });

  it('drops the answer to a run a newer one replaced', async () => {
    let first!: (r: ExploreResult) => void;
    const newer = { ...VALUE, value: 91 };
    const run = vi
      .fn()
      .mockReturnValueOnce(new Promise((r) => (first = r)))
      .mockResolvedValueOnce(newer);
    const model = new ExploreModel(api({ run }));
    const a = model.run(DEFAULT_QUERY);
    await model.run(DEFAULT_QUERY);
    first(VALUE);
    await a;
    expect(model.result.value).toEqual(newer);
  });

  it('shows the chosen view when the shape allows it', async () => {
    const model = new ExploreModel(api());
    model.chosenView.value = 'bars';
    expect(model.view.value).toBe('stat');
    model.query.value = { ...DEFAULT_QUERY, groupBy: ['driver'] };
    expect(model.view.value).toBe('bars');
  });
});

describe('ExploreModel metrics', () => {
  const SAVED: MetricSummary = {
    id: 9,
    name: 'Best',
    slug: 'best',
    description: null,
    builtin: false,
    owned: true,
    definition: {
      source: 'laps',
      field: 'lap_time',
      aggregation: 'min',
      filter: {},
      window: { kind: 'all' },
    },
  };
  const metricsApi = (over: Partial<Record<keyof MetricsApi, ReturnType<typeof vi.fn>>> = {}) =>
    ({
      list: vi
        .fn()
        .mockResolvedValue([
          SAVED,
          { ...SAVED, id: 1, slug: 'best_lap', builtin: true, owned: false },
        ]),
      get: vi.fn().mockResolvedValue(SAVED),
      create: vi.fn().mockResolvedValue(SAVED),
      update: vi.fn().mockResolvedValue(SAVED),
      remove: vi.fn(),
      clone: vi.fn(),
      evaluateFor: vi.fn(),
      sessions: vi.fn(),
      targets: vi.fn(),
      ...over,
    }) as unknown as MetricsApi;

  it("loads the caller's own metrics only", async () => {
    const model = new ExploreModel(api(), metricsApi());
    await model.loadMine();
    expect(model.mine.value?.map((m) => m.id)).toEqual([9]);
  });

  it('saves the draft query as a metric, and edits it from then on', async () => {
    const metrics = metricsApi();
    const model = new ExploreModel(api(), metrics);
    model.query.value = {
      ...DEFAULT_QUERY,
      sessions: ['902:0'],
      filter: { validForPace: true, cars: [3] },
    };

    const outcome = await model.saveAs({ name: 'Best', slug: 'best', description: null });

    expect(outcome.ok).toBe(true);
    expect(metrics.create).toHaveBeenCalledWith({
      name: 'Best',
      slug: 'best',
      description: null,
      definition: {
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        filter: { validForPace: true },
        window: { kind: 'all' },
      },
    });
    expect(model.editing.value).toEqual(SAVED);
  });

  it('refuses to save a grouped query', async () => {
    const metrics = metricsApi();
    const model = new ExploreModel(api(), metrics);
    model.query.value = { ...DEFAULT_QUERY, groupBy: ['driver'] };

    expect(await model.saveAs({ name: 'x', slug: 'x', description: null })).toEqual({
      ok: false,
      message: "Grouped queries can't be saved yet",
    });
    expect(metrics.create).not.toHaveBeenCalled();
  });

  it("gives the server's refusal in its words", async () => {
    const model = new ExploreModel(
      api(),
      metricsApi({
        create: vi.fn().mockRejectedValue(new ApiError(409, 'x', 'limit', 'you have 25 metrics')),
      }),
    );
    expect(await model.saveAs({ name: 'x', slug: 'x', description: null })).toEqual({
      ok: false,
      message: 'you have 25 metrics',
    });
  });

  it("updates the edited metric's definition, keeping its name and slug", async () => {
    const metrics = metricsApi();
    const model = new ExploreModel(api(), metrics);
    model.editing.value = SAVED;
    model.query.value = { ...DEFAULT_QUERY, aggregation: 'max', axis: 'lap' };

    await model.updateEditing();

    expect(metrics.update).toHaveBeenCalledWith(9, {
      name: 'Best',
      slug: 'best',
      description: null,
      definition: {
        source: 'laps',
        field: 'lap_time',
        aggregation: 'max',
        filter: { validForPace: true },
        window: { kind: 'all' },
        shape: 'series',
        groupBy: 'lap',
        limit: 60,
      },
    });
  });

  it('opens a metric for editing, and says when it no longer exists', async () => {
    const model = new ExploreModel(
      api(),
      metricsApi({ get: vi.fn().mockRejectedValue(new ApiError(404, 'x')) }),
    );
    expect(await model.loadMetric(9)).toEqual({
      ok: false,
      message: 'That metric no longer exists',
    });
    expect(model.editing.value).toBeNull();
  });
});

describe('ExploreModel live results', () => {
  const LIVE: ExploreResult = { ...VALUE, live: true, versions: { '902:0': { laps: 3 } } };
  const ready = async (
    run = vi.fn().mockResolvedValue(LIVE),
    cars = vi.fn().mockResolvedValue([]),
  ) => {
    const model = new ExploreModel(api({ run, cars }), {} as MetricsApi);
    await model.load();
    await model.run(DEFAULT_QUERY);
    return { model, run, cars };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('fetches a live result again when a kind it reads moved on', async () => {
    const { model, run } = await ready();

    expect(model.onSignal({ kind: 'changed', sessionKey: '902:0', versions: { laps: 4 } })).toBe(
      true,
    );
    await flush();

    expect(run).toHaveBeenCalledTimes(2);
    expect(model.updatedAt.value).not.toBeNull();
  });

  it('ignores a kind it does not read, another session, and a result that is not live', async () => {
    const { model, run } = await ready();

    expect(
      model.onSignal({
        kind: 'changed',
        sessionKey: '902:0',
        versions: { laps: 3, car_samples: 9 },
      }),
    ).toBe(false);
    expect(model.onSignal({ kind: 'changed', sessionKey: '901:0', versions: { laps: 9 } })).toBe(
      false,
    );
    model.result.value = VALUE;
    expect(model.onSignal({ kind: 'changed', sessionKey: '902:0', versions: { laps: 9 } })).toBe(
      false,
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('fetches a result over samples at most every sampleRefetchMs', async () => {
    const samples: ExploreResult = {
      ...VALUE,
      live: true,
      versions: { '902:0': { telemetry_samples: 1 } },
    };
    const run = vi.fn().mockResolvedValue(samples);
    const model = new ExploreModel(api({ run }), {} as MetricsApi);
    await model.load();
    await model.run({ ...DEFAULT_QUERY, source: 'telemetry_samples', field: 'speed', filter: {} });
    const changed = (n: number) => ({
      kind: 'changed' as const,
      sessionKey: '902:0',
      versions: { telemetry_samples: n },
    });

    expect(model.onSignal(changed(2), 1_000_000)).toBe(true);
    await flush();
    expect(model.onSignal(changed(3), 1_005_000)).toBe(false);
    expect(model.onSignal(changed(4), 1_010_000)).toBe(true);
  });

  it('fetches again on joining the room, as signals may have been missed', async () => {
    const { model, run } = await ready();

    expect(model.onSignal({ kind: 'joined', sessionKey: '902:0' })).toBe(true);
    await flush();

    expect(run).toHaveBeenCalledTimes(2);
  });

  it('runs one fetch at a time and one more when asked meanwhile', async () => {
    const { model, run } = await ready();
    let release!: (r: ExploreResult) => void;
    run.mockReturnValueOnce(new Promise((r) => (release = r)));

    const first = model.refresh();
    void model.refresh();
    void model.refresh();
    release(LIVE);
    await first;

    expect(run).toHaveBeenCalledTimes(3);
  });

  it('keeps the result shown when a fetch fails, and says so', async () => {
    const { model, run } = await ready();
    run.mockRejectedValueOnce(new TypeError('fetch failed'));

    await model.refresh();

    expect(model.result.value).toEqual(LIVE);
    expect(model.refreshFailed.value).toBe(true);
    expect(model.status.value).toBe('ready');
  });

  it('drops a fetched result when a new run started meanwhile', async () => {
    const { model, run } = await ready();
    let release!: (r: ExploreResult) => void;
    run.mockReturnValueOnce(new Promise((r) => (release = r)));
    const refreshing = model.refresh();
    const other: ExploreResult = { ...LIVE, value: 70 };
    run.mockResolvedValueOnce(other);
    await model.run({ ...DEFAULT_QUERY, aggregation: 'min' });

    release({ ...LIVE, value: 1 });
    await refreshing;

    expect(model.result.value).toEqual(other);
  });

  it("loads a session's cars once", async () => {
    const cars = vi
      .fn()
      .mockResolvedValue([{ carIdx: 3, carNumber: '23', teamName: null, carClassName: null }]);
    const { model } = await ready(undefined, cars);

    await model.loadCars('902:0');
    await model.loadCars('902:0');

    expect(cars).toHaveBeenCalledTimes(1);
    expect(model.cars.value.get('902:0')).toHaveLength(1);
  });
});
