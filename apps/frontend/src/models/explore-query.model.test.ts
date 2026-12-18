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
  carDataLimited: false, unresolved: [], live: false, versions: {},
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
    expect(exploreError(new ApiError(400, 'x', 'invalid', 'The query is not valid'))).toBe('The query is not valid');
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
    const model = new ExploreModel(api({ catalogue: vi.fn().mockRejectedValue(new ApiError(503, 'x', null, 'Down')) }));
    await model.load();
    expect(model.loadError.value).toBe('Down');
  });

  it('is running until the answer comes, then ready with the result and the query it answers', async () => {
    let resolve!: (r: ExploreResult) => void;
    const model = new ExploreModel(api({ run: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) }));
    const done = model.run(DEFAULT_QUERY);
    expect(model.status.value).toBe('running');

    resolve(VALUE);
    await done;
    expect(model.status.value).toBe('ready');
    expect(model.result.value).toEqual(VALUE);
    expect(model.ran.value).toEqual(DEFAULT_QUERY);
  });

  it('keeps the previous result and says what went wrong when a run fails', async () => {
    const run = vi.fn().mockResolvedValueOnce(VALUE).mockRejectedValueOnce(new ApiError(400, 'x', 'invalid', 'Bad query'));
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
    definition: { source: 'laps', field: 'lap_time', aggregation: 'min', filter: {}, window: { kind: 'all' } },
  };
  const metricsApi = (over: Partial<Record<keyof MetricsApi, ReturnType<typeof vi.fn>>> = {}) =>
    ({
      list: vi.fn().mockResolvedValue([SAVED, { ...SAVED, id: 1, slug: 'best_lap', builtin: true, owned: false }]),
      get: vi.fn().mockResolvedValue(SAVED),
      create: vi.fn().mockResolvedValue(SAVED),
      update: vi.fn().mockResolvedValue(SAVED),
      remove: vi.fn(),
      clone: vi.fn(),
      evaluateMine: vi.fn(),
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
    model.query.value = { ...DEFAULT_QUERY, sessions: ['902:0'], filter: { validForPace: true, cars: [3] } };

    const outcome = await model.saveAs({ name: 'Best', slug: 'best', description: null });

    expect(outcome.ok).toBe(true);
    expect(metrics.create).toHaveBeenCalledWith({
      name: 'Best',
      slug: 'best',
      description: null,
      definition: { source: 'laps', field: 'lap_time', aggregation: 'avg', filter: { validForPace: true }, window: { kind: 'all' } },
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
      metricsApi({ create: vi.fn().mockRejectedValue(new ApiError(409, 'x', 'limit', 'you have 25 metrics')) }),
    );
    expect(await model.saveAs({ name: 'x', slug: 'x', description: null })).toEqual({ ok: false, message: 'you have 25 metrics' });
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
    const model = new ExploreModel(api(), metricsApi({ get: vi.fn().mockRejectedValue(new ApiError(404, 'x')) }));
    expect(await model.loadMetric(9)).toEqual({ ok: false, message: 'That metric no longer exists' });
    expect(model.editing.value).toBeNull();
  });
});
