import { apiFetch } from './api';

/** A metric offered to overlays under `metrics.<slug>` (Docs/Specs/contracts/metrics-api.md). */
export interface ExposedMetric {
  slug: string;
  name: string;
  /** A series has `points`; a value metric has `value`. */
  series: boolean;
  /** Read from telemetry samples, which have no car: only the player and the current driver apply. */
  playerOnly: boolean;
}

type Fetcher = <T>(path: string) => Promise<T>;

/** The metrics with `exposed: true` and a slug, in the server's order (built-ins first). */
export async function listExposedMetrics(fetcher: Fetcher = apiFetch): Promise<ExposedMetric[]> {
  const body = await fetcher<unknown>('/api/v1/metrics');
  const metrics = (body as { metrics?: unknown } | null)?.metrics;
  if (!Array.isArray(metrics)) return [];
  return metrics.flatMap((m: unknown) => {
    const row = m as { slug?: unknown; name?: unknown; exposed?: unknown; definition?: { shape?: unknown; source?: unknown } };
    if (row?.exposed !== true || typeof row.slug !== 'string' || !row.slug || typeof row.name !== 'string') return [];
    return [
      {
        slug: row.slug,
        name: row.name,
        series: row.definition?.shape === 'series',
        playerOnly: row.definition?.source === 'telemetry_samples',
      },
    ];
  });
}
