export type MetricSource = 'laps' | 'stints' | 'pit_stops' | 'car_samples' | 'telemetry_samples';
export type MetricAggregation = 'avg' | 'min' | 'max' | 'sum' | 'count' | 'percentile';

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

export interface MetricDefinition {
  source: MetricSource;
  field: string;
  aggregation: MetricAggregation;
  /** Only with `percentile`, in [0, 1]. */
  p?: number;
  filter: MetricFilter;
  window: MetricWindow;
}

/** Who an evaluation is about. It overrides the definition's own filter. */
export interface MetricTarget {
  carIdx?: number;
  driverId?: string;
}

export interface MetricResult {
  /** null means no data, which is not the same as zero. */
  value: number | null;
  samples: number;
  /** The open (in-progress) stint contributed, so the value can still change. */
  partial: boolean;
  status: 'ok' | 'no_data';
}

export interface MetricRow {
  id: number;
  name: string;
  description: string | null;
  definition: MetricDefinition;
  builtin: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MetricErrorCode =
  | 'invalid'
  | 'not_found'
  | 'conflict'
  | 'builtin'
  | 'timeout'
  | 'unavailable';

/**
 * Matched with `isMetricError`, never `instanceof`: after a dev SSR reload a
 * `globalThis`-anchored holder can throw a class from the previous module.
 */
export class MetricError extends Error {
  readonly isMetricError = true;
  constructor(
    readonly code: MetricErrorCode,
    message: string,
    /** Field-level problems, keyed by path (`filter.carClass`, `window.n`, …). */
    readonly errors: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'MetricError';
  }
}

export function isMetricError(e: unknown): e is MetricError {
  return (
    typeof e === 'object' && e !== null && (e as { isMetricError?: unknown }).isMetricError === true
  );
}
