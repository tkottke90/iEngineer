import { describe, expect, it, vi } from 'vitest';
import { listBuiltinMetrics } from './metrics.service';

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
