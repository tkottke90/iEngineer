import type { MetricDefinition } from '@iracing-engineer/types';
import type { SessionSummary } from '@/routes/data-explorer/explore-query.utils';
import { listSessions } from './explore.service';
import { apiFetch, apiSend } from './api';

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
type Sender = <T>(method: string, path: string, body?: unknown) => Promise<T>;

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

// Saved metrics (Docs/Specs/metric-builder.md, contract Docs/Specs/contracts/metrics-api.md).

/** A metric as the caller sees it: a built-in, or one of their own. */
export interface MetricSummary {
  id: number;
  name: string;
  slug: string | null;
  description: string | null;
  builtin: boolean;
  owned: boolean;
  definition: MetricDefinition;
}

export interface MetricInput {
  name: string;
  slug: string;
  description: string | null;
  definition: MetricDefinition;
}

/** A metric's value for the caller's car: a number, or a series' points; null is no data. */
export interface MetricValue {
  status: 'ok' | 'no_data';
  partial: boolean;
  value: number | null;
  points: { x: number; y: number }[] | null;
}

export interface MetricsApi {
  list(): Promise<MetricSummary[]>;
  get(id: number): Promise<MetricSummary>;
  create(input: MetricInput): Promise<MetricSummary>;
  update(id: number, input: MetricInput): Promise<MetricSummary>;
  remove(id: number): Promise<void>;
  clone(id: number): Promise<MetricSummary>;
  /** The metric for the caller's own car in a session, as `player` reads it in their overlays. */
  evaluateMine(id: number, session: string): Promise<MetricValue>;
  /** The session the Metrics page shows values for: the caller's live one, else their newest; null with none. */
  defaultSession(): Promise<SessionSummary | null>;
}

/** A metric row from the server, or null when it is not one. */
export function parseMetric(raw: unknown): MetricSummary | null {
  const r = raw as Partial<Record<keyof MetricSummary, unknown>> | null;
  if (!r || typeof r.id !== 'number' || typeof r.name !== 'string' || typeof r.definition !== 'object' || !r.definition) {
    return null;
  }
  return {
    id: r.id,
    name: r.name,
    slug: typeof r.slug === 'string' ? r.slug : null,
    description: typeof r.description === 'string' ? r.description : null,
    builtin: r.builtin === true,
    owned: r.owned === true,
    definition: r.definition as MetricDefinition,
  };
}

const must = (raw: unknown): MetricSummary => {
  const m = parseMetric(raw);
  if (!m) throw new Error('The server answered something that is not a metric');
  return m;
};

export function parseMetricValue(raw: unknown): MetricValue {
  const r = raw as { status?: unknown; partial?: unknown; value?: unknown; points?: unknown } | null;
  const points = Array.isArray(r?.points)
    ? r.points.filter((p): p is { x: number; y: number } => typeof p?.x === 'number' && typeof p?.y === 'number')
    : null;
  return {
    status: r?.status === 'ok' ? 'ok' : 'no_data',
    partial: r?.partial === true,
    value: typeof r?.value === 'number' ? r.value : null,
    points,
  };
}

export function createMetricsApi(fetcher: Fetcher = apiFetch, send: Sender = apiSend): MetricsApi {
  return {
    list: async () => {
      const body = await fetcher<{ metrics?: unknown } | null>('/api/v1/metrics');
      return Array.isArray(body?.metrics) ? body.metrics.flatMap((m) => parseMetric(m) ?? []) : [];
    },
    get: async (id) => must(await fetcher(`/api/v1/metrics/${id}`)),
    create: async (input) => must(await send('POST', '/api/v1/metrics', input)),
    update: async (id, input) => must(await send('PUT', `/api/v1/metrics/${id}`, input)),
    remove: async (id) => {
      await send('DELETE', `/api/v1/metrics/${id}`);
    },
    clone: async (id) => must(await send('POST', `/api/v1/metrics/${id}/clone`)),
    evaluateMine: async (id, session) =>
      parseMetricValue(
        await fetcher(`/api/v1/metrics/${id}/evaluate?target=mine&session=${encodeURIComponent(session)}`),
      ),
    defaultSession: async () => {
      const [sessions, live] = await Promise.all([
        listSessions(fetcher),
        fetcher<{ live?: unknown } | null>('/api/v1/metrics/sessions?limit=1').then((b) =>
          typeof b?.live === 'string' ? b.live : null,
        ),
      ]);
      return sessions.find((x) => x.sessionKey === live) ?? sessions[0] ?? null;
    },
  };
}

export const metricsApi = createMetricsApi();
