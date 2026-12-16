import { describe, expect, it, vi } from 'vitest';
import { listExposedMetrics } from './metrics.service';

const row = (over: Record<string, unknown>) => ({
  id: 1,
  name: 'Best lap',
  description: null,
  definition: { source: 'laps', field: 'lap_time', aggregate: 'min', shape: 'value' },
  builtin: true,
  exposed: true,
  slug: 'best_lap',
  ...over,
});

const fetcher = (body: unknown) => vi.fn().mockResolvedValue(body) as unknown as <T>(path: string) => Promise<T>;

describe('listExposedMetrics', () => {
  it('reads the metrics list', async () => {
    const f = fetcher({ metrics: [] });
    await listExposedMetrics(f);
    expect(f).toHaveBeenCalledWith('/api/v1/metrics');
  });

  it('keeps the exposed metrics with a slug, in order', async () => {
    const metrics = [
      row({ slug: 'best_lap', name: 'Best lap' }),
      row({ slug: null, exposed: false, name: 'Mine' }),
      row({ slug: 'stint_avg', name: 'Stint average' }),
      row({ slug: 'hidden', exposed: false }),
    ];
    expect((await listExposedMetrics(fetcher({ metrics }))).map((m) => m.slug)).toEqual(['best_lap', 'stint_avg']);
  });

  it('says which are series and which come from telemetry samples', async () => {
    const metrics = [
      row({ slug: 'trace', definition: { source: 'telemetry_samples', shape: 'series' } }),
      row({ slug: 'best_lap' }),
    ];
    expect(await listExposedMetrics(fetcher({ metrics }))).toEqual([
      { slug: 'trace', name: 'Best lap', series: true, playerOnly: true },
      { slug: 'best_lap', name: 'Best lap', series: false, playerOnly: false },
    ]);
  });

  it('gives nothing for a body that is not a metrics list', async () => {
    expect(await listExposedMetrics(fetcher({ error: 'x' }))).toEqual([]);
    expect(await listExposedMetrics(fetcher(null))).toEqual([]);
  });
});
