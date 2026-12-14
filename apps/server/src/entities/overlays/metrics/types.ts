// The types and entryKey of apps/hub-server/src/overlays/metrics/cache.ts; its snapshot is OverlayMetrics (Docs/Specs/server-overlays-metrics.md).
import type { MetricDefinition, MetricResult, MetricSeriesResult } from '../../../types/metrics.js';
import { targetKey, type AliasTarget } from './aliases.js';

/** A metric offered to overlays, as the evaluator last saw it. */
export interface ExposedMetric {
  id: number;
  slug: string;
  name: string;
  definition: MetricDefinition;
  /** Changes when the metric is edited, so cached values of the old definition are dropped. */
  stamp: string;
}

export interface CachedResult {
  result: MetricResult | MetricSeriesResult;
  /** When it was evaluated (ms). */
  at: number;
  /** The last refresh of this entry failed; the previous result is still served. */
  stale: boolean;
  stamp: string;
}

export interface TeammateRef {
  id: string;
  name: string;
}

export interface MetricsSnapshot {
  sessionKey: string | null;
  exposed: readonly ExposedMetric[];
  entries: ReadonlyMap<string, CachedResult>;
  teammates: readonly TeammateRef[];
}

/** What the context builder reads. Pure access to memory: nothing here touches PostgreSQL. */
export interface MetricsInput {
  exposed: readonly ExposedMetric[];
  get: (metricId: number, target: AliasTarget) => CachedResult | undefined;
  teammates: readonly TeammateRef[];
  occupant: (carIdx: number) => string | null;
}

export const entryKey = (metricId: number, target: AliasTarget): string =>
  `${metricId}|${targetKey(target)}`;
