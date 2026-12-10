import type { MetricDefinition, MetricResult, MetricSeriesResult } from '../../metrics/types.js';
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

const empty = (): MetricsSnapshot => ({
  sessionKey: null,
  exposed: [],
  entries: new Map(),
  teammates: [],
});

// Anchored on globalThis: in dev, Vite can load the pipeline and the page
// loaders through different module graphs.
const KEY = Symbol.for('iracing-engineer.overlay-metrics');
type G = typeof globalThis & { [KEY]?: MetricsSnapshot };

export function getMetricsSnapshot(): MetricsSnapshot {
  return ((globalThis as G)[KEY] ??= empty());
}

export function setMetricsSnapshot(s: MetricsSnapshot): void {
  (globalThis as G)[KEY] = s;
}

export function clearMetricsSnapshot(): void {
  (globalThis as G)[KEY] = empty();
}

/** The metrics offered to overlays, for the sample feed and the editor. */
export function exposedMetrics(): readonly ExposedMetric[] {
  return getMetricsSnapshot().exposed;
}

/** The context builder's view of the snapshot. A value of an edited metric counts as not yet evaluated. */
export function metricsInput(occupant: (carIdx: number) => string | null): MetricsInput {
  const s = getMetricsSnapshot();
  const stamps = new Map(s.exposed.map((m) => [m.id, m.stamp]));
  return {
    exposed: s.exposed,
    teammates: s.teammates,
    occupant,
    get: (id, target) => {
      const e = s.entries.get(entryKey(id, target));
      return e && e.stamp === stamps.get(id) ? e : undefined;
    },
  };
}
