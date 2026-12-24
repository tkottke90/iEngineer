// Metric rules the server and the page share (Docs/Specs/metric-builder.md, contract Docs/Specs/contracts/metrics-api.md).

/** A metric's key in templates: `metrics.<slug>.<alias>`. */
export const METRIC_SLUG_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

/** The built-ins' slugs. A user's metric may not take one, so `metrics.<slug>` names one metric in an overlay. */
export const BUILTIN_SLUGS: readonly string[] = [
  'avg_lap',
  'best_lap',
  'stint_avg',
  'avg_by_stint',
  'pit_time',
];

/** A template-safe key from a metric name: "Stint pace (valid)" becomes "stint_pace_valid". */
export function metricSlugFromName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  if (s === '') return 'metric';
  return /^[a-z]/.test(s) ? s : `m_${s}`.slice(0, 40);
}

export type MetricSource = 'laps' | 'stints' | 'pit_stops' | 'car_samples' | 'telemetry_samples';
/** `first` and `last` (by the source's time column) apply to laps, stints and pit stops only. */
export type MetricAggregation =
  | 'avg'
  | 'min'
  | 'max'
  | 'sum'
  | 'count'
  | 'percentile'
  | 'stddev'
  | 'first'
  | 'last';
export type MetricShape = 'value' | 'series';
export type MetricGroupBy = 'lap' | 'stint';

export interface MetricFilter {
  /** iRacing car class id, resolved through `session_cars`. */
  carClass?: number | null;
  carIdx?: number | null;
  driverId?: string | null;
  /** A stint number, or `'last'`: the last stint of each matched car (or of the driver). */
  stint?: number | 'last' | null;
  validForPace?: boolean | null;
  validForFuel?: boolean | null;
}

export type MetricWindow = { kind: 'all' } | { kind: 'lastN'; n: number } | { kind: 'lastStint' };

/** A declarative metric (contract Docs/Specs/contracts/metrics-api.md), checked against the server's whitelist. */
export interface MetricDefinition {
  source: MetricSource;
  field: string;
  aggregation: MetricAggregation;
  /** Only with `percentile`, in [0, 1]. */
  p?: number;
  filter: MetricFilter;
  window: MetricWindow;
  /** Absent means a single value. A series is one point per lap or per stint. */
  shape?: MetricShape;
  /** Series only. */
  groupBy?: MetricGroupBy;
  /** Series by lap only: each point aggregates the laps `x - rolling + 1 … x`. */
  rolling?: number;
  /** Series only, not with `rolling`: each point is the running total up to it. */
  cumulative?: boolean;
  /** Series only: the newest N points are kept. Defaults to 60. */
  limit?: number;
}
