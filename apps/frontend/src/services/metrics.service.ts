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

/** The built-in metrics, in the server's order. The caller's own metrics are listed under Fields (Docs/Specs/metric-builder.md §5). */
export async function listBuiltinMetrics(fetcher: Fetcher = apiFetch): Promise<ExposedMetric[]> {
  const body = await fetcher<unknown>('/api/v1/metrics');
  const metrics = (body as { metrics?: unknown } | null)?.metrics;
  if (!Array.isArray(metrics)) return [];
  return metrics.flatMap((m: unknown) => {
    const row = m as { slug?: unknown; name?: unknown; builtin?: unknown; definition?: { shape?: unknown; source?: unknown } };
    if (row?.builtin !== true || typeof row.slug !== 'string' || !row.slug || typeof row.name !== 'string') return [];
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
