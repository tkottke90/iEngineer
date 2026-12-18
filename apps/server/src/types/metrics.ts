// Ported from apps/hub-server/src/metrics/types.ts (Docs/Specs/server-metrics.md). MetricError is an HTTPError here.
import { HTTPError } from '../errors/http.js';
export type MetricSource = 'laps' | 'stints' | 'pit_stops' | 'car_samples' | 'telemetry_samples';
export type MetricAggregation = 'avg' | 'min' | 'max' | 'sum' | 'count' | 'percentile' | 'stddev';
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
  /** Series only: the newest N points are kept. Defaults to `DEFAULT_SERIES_LIMIT`. */
  limit?: number;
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

/** One point of a series: `x` is the lap number or the car's stint number. */
export interface MetricPoint {
  x: number;
  y: number;
  /** Series by stint: the driver the stint belongs to, when known. */
  driverId?: string;
}

export interface MetricSeriesResult {
  /** Oldest first. Sparse: a lap or stint with no data has no point. */
  points: MetricPoint[];
  /** The newest point comes from the open stint or lap, so it can still change. */
  partial: boolean;
  status: 'ok' | 'no_data';
}

export interface MetricRow {
  id: number;
  name: string;
  description: string | null;
  definition: MetricDefinition;
  builtin: boolean;
  /** The key templates use: `metrics.<slug>`. Every user metric and built-in has one. */
  slug: string | null;
  /** The owner; null for a built-in (Docs/Specs/metric-builder.md §1). */
  userId: number | null;
  /** The caller owns it. */
  owned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MetricErrorCode =
  'invalid' | 'not_found' | 'conflict' | 'limit' | 'builtin' | 'timeout' | 'unavailable';

const STATUS: Record<MetricErrorCode, number> = {
  invalid: 400,
  builtin: 403,
  not_found: 404,
  conflict: 409,
  limit: 409,
  unavailable: 503,
  timeout: 504,
};

/**
 * An HTTP error whose status follows its code; `code` and `errors` reach the client as `details` through
 * error_middleware, and its message is shown even on a 503/504. Kept matchable with `isMetricError`, as in the hub.
 */
export class MetricError extends HTTPError {
  readonly isMetricError = true;
  override readonly expose = true;
  constructor(
    readonly code: MetricErrorCode,
    message: string,
    /** Field-level problems, keyed by path (`filter.carClass`, `window.n`, …). */
    readonly errors: Record<string, string> = {},
  ) {
    super(message, STATUS[code]);
    this.name = 'MetricError';
    this.metadata = { code, errors };
  }
}

export function isMetricError(e: unknown): e is MetricError {
  return (
    typeof e === 'object' && e !== null && (e as { isMetricError?: unknown }).isMetricError === true
  );
}
