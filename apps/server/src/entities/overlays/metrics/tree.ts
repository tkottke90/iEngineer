// Ported from apps/hub-server/src/overlays/metrics/tree.ts (Docs/Specs/server-overlays-serving.md).
import type {
  OverlayMetricEntry,
  OverlayMetrics,
  OverlayMetricTeammate,
} from '@iracing-engineer/types';
import type { MetricResult, MetricSeriesResult } from '../../../types/metrics.js';
import {
  CAR_ALIASES,
  DRIVER_ALIASES,
  TEAMMATES,
  resolveTargets,
  type AliasContext,
  type AliasTarget,
} from './aliases.js';
import type { CachedResult, ExposedMetric, MetricsInput } from './types.js';

const isSeries = (m: ExposedMetric): boolean => m.definition.shape === 'series';

function entry(
  m: ExposedMetric,
  target: AliasTarget | null,
  cached: CachedResult | undefined,
): OverlayMetricEntry {
  const series = isSeries(m);
  if (target === null) {
    return series
      ? { points: [], partial: false, status: 'no_data' }
      : { value: null, samples: 0, partial: false, status: 'no_data' };
  }
  if (!cached) {
    return series
      ? { points: [], partial: false, status: 'pending' }
      : { value: null, samples: 0, partial: false, status: 'pending' };
  }
  const r = cached.result;
  const status = cached.stale && r.status === 'ok' ? 'stale' : r.status;
  if (series) {
    const s = r as MetricSeriesResult;
    return { points: s.points.map((p) => ({ ...p })), partial: s.partial, status };
  }
  const v = r as MetricResult;
  return { value: v.value, samples: v.samples, partial: v.partial, status };
}

/**
 * `metrics.<slug>.<alias>` for every metric offered to overlays. Pure: aliases
 * are resolved from the standings the context already holds, and values come
 * from the evaluator's cache. A position change moves `ahead` to another car
 * at once, with no query.
 */
export function buildMetricsTree(
  input: MetricsInput,
  ctx: Omit<AliasContext, 'occupant'>,
): OverlayMetrics {
  const out: OverlayMetrics = {};
  const alias: AliasContext = { ...ctx, occupant: input.occupant };
  for (const m of input.exposed) {
    const targets = resolveTargets(alias, m.definition);
    const node: OverlayMetrics[string] = {};
    for (const a of [...CAR_ALIASES, ...DRIVER_ALIASES]) {
      const t = targets[a];
      node[a] = entry(m, t, t ? input.get(m.id, t) : undefined);
    }
    node[TEAMMATES] = input.teammates.map((d): OverlayMetricTeammate => {
      const t: AliasTarget = { kind: 'driver', id: d.id };
      return { ...entry(m, t, input.get(m.id, t)), driver: { id: d.id, name: d.name } };
    });
    out[m.slug] = node;
  }
  return out;
}
