import { describe, expect, it, vi } from 'vitest';
import { createMetricsApi, listBuiltinMetrics, parseMetric, parseMetricValue } from './metrics.service';

const row = (over: Record<string, unknown>) => ({
  id: 1,
  name: 'Best lap',
  description: null,
  definition: { source: 'laps', field: 'lap_time', aggregate: 'min', shape: 'value' },
  builtin: true,
  owned: false,
  slug: 'best_lap',
  ...over,
});

const fetcher = (body: unknown) => vi.fn().mockResolvedValue(body) as unknown as <T>(path: string) => Promise<T>;

describe('listBuiltinMetrics', () => {
  it('reads the metrics list', async () => {
    const f = fetcher({ metrics: [] });
    await listBuiltinMetrics(f);
    expect(f).toHaveBeenCalledWith('/api/v1/metrics');
  });

  it('keeps the built-ins with a slug, in order', async () => {
    const metrics = [
      row({ slug: 'best_lap', name: 'Best lap' }),
      row({ slug: 'mine', builtin: false, owned: true, name: 'Mine' }),
      row({ slug: 'stint_avg', name: 'Stint average' }),
      row({ slug: null, name: 'No slug' }),
    ];
    expect((await listBuiltinMetrics(fetcher({ metrics }))).map((m) => m.slug)).toEqual(['best_lap', 'stint_avg']);
  });

  it('says which are series and which come from telemetry samples', async () => {
    const metrics = [
      row({ slug: 'trace', definition: { source: 'telemetry_samples', shape: 'series' } }),
      row({ slug: 'best_lap' }),
    ];
    expect(await listBuiltinMetrics(fetcher({ metrics }))).toEqual([
      { slug: 'trace', name: 'Best lap', series: true, playerOnly: true },
      { slug: 'best_lap', name: 'Best lap', series: false, playerOnly: false },
    ]);
  });

  it('gives nothing for a body that is not a metrics list', async () => {
    expect(await listBuiltinMetrics(fetcher({ error: 'x' }))).toEqual([]);
    expect(await listBuiltinMetrics(fetcher(null))).toEqual([]);
  });
});

describe('parseMetric', () => {
  it('reads a metric row', () => {
    expect(parseMetric(row({ id: 9, owned: true, builtin: false, slug: 'mine' }))).toMatchObject({ id: 9, owned: true, slug: 'mine' });
  });

  it('gives null for something that is not a metric', () => {
    expect(parseMetric({ id: 'x' })).toBeNull();
    expect(parseMetric(null)).toBeNull();
  });
});

describe('parseMetricValue', () => {
  it('reads a value, null being no data', () => {
    expect(parseMetricValue({ status: 'ok', value: 90, partial: true })).toEqual({ status: 'ok', value: 90, partial: true, points: null });
    expect(parseMetricValue({ status: 'no_data', value: null, partial: false })).toMatchObject({ status: 'no_data', value: null });
  });

  it("reads a series' points", () => {
    expect(parseMetricValue({ status: 'ok', points: [{ x: 1, y: 2 }, { x: 'bad' }], partial: false }).points).toEqual([{ x: 1, y: 2 }]);
  });
});

describe('createMetricsApi', () => {
  const send = () => vi.fn().mockResolvedValue(row({ id: 9 }));

  it("lists the caller's metrics and the built-ins", async () => {
    const f = fetcher({ metrics: [row({ id: 1 }), { bad: true }] });
    expect((await createMetricsApi(f).list()).map((m) => m.id)).toEqual([1]);
  });

  it('creates, updates, deletes and copies through the metrics routes', async () => {
    const s = send();
    const api = createMetricsApi(fetcher(null), s as never);
    const input = { name: 'X', slug: 'x', description: null, definition: row({}).definition as never };
    await api.create(input);
    await api.update(9, input);
    await api.remove(9);
    await api.clone(1);
    expect(s.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['POST', '/api/v1/metrics'],
      ['PUT', '/api/v1/metrics/9'],
      ['DELETE', '/api/v1/metrics/9'],
      ['POST', '/api/v1/metrics/1/clone'],
    ]);
  });

  it("evaluates a metric for the caller's car in a session", async () => {
    const f = fetcher({ status: 'ok', value: 90, partial: false });
    await createMetricsApi(f).evaluateMine(9, '902:0');
    expect(f).toHaveBeenCalledWith('/api/v1/metrics/9/evaluate?target=mine&session=902%3A0');
  });

  it("picks the caller's live session for values, else their newest", async () => {
    const sessions = [
      { sessionKey: '902:0', trackName: 'Spa', startedAt: '2026-12-17T20:00:00Z' },
      { sessionKey: '901:0', trackName: 'Monza', startedAt: '2026-12-10T20:00:00Z' },
    ];
    const answer = (live: string | null) =>
      vi.fn().mockImplementation(async (path: string) =>
        path.includes('limit=30') ? { live, sessions } : { live, sessions: sessions.slice(0, 1) },
      ) as unknown as <T>(path: string) => Promise<T>;
    expect((await createMetricsApi(answer('901:0')).defaultSession())?.sessionKey).toBe('901:0');
    expect((await createMetricsApi(answer(null)).defaultSession())?.sessionKey).toBe('902:0');
  });
});
