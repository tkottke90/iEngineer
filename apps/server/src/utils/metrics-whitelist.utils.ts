// Ported from apps/hub-server/src/metrics/whitelist.ts (Docs/Specs/server-metrics.md).
import type { MetricAggregation, MetricGroupBy, MetricSource } from '../types/metrics.js';

type FilterKey = 'carClass' | 'carIdx' | 'driverId' | 'stint' | 'validForPace' | 'validForFuel';

interface FieldSpec {
  /** SQL over the table aliased `t`. Fixed text: nothing user-supplied reaches it. */
  expr: string;
  aggregations: readonly MetricAggregation[];
  /** Car data (fuel, inputs, pit service): only the caller's cars (Docs/Specs/session-bindings.md §4). */
  carData?: boolean;
  /** A rolled-up session's rows for this field when they are not in the source's stats table (`rollup.table`). */
  rollupTable?: string;
}

export interface SourceSpec {
  table: string;
  /** Column the `lastN` window orders by (newest first). */
  orderBy: string;
  fields: Record<string, FieldSpec>;
  filters: readonly FilterKey[];
  /** Has `t.lap`, so the stint filter and `lastStint` can be resolved through `stints`. */
  stintScoped: boolean;
  /** Has `t.car_idx` (the player-only telemetry series does not). */
  hasCar: boolean;
  /** How a series over this source can be grouped. Empty: no series. */
  seriesGroups: readonly MetricGroupBy[];
  /**
   * `first` and `last` (by `orderBy`) are offered on every field. Not on sample sources: over a rolled-up session they
   * would be a tenth of a lap's mean, not a sample.
   */
  firstLast: boolean;
  /**
   * Where a finished session's rows live once they have rolled up (Docs/Specs/data-retention.md §3): a stats table with
   * `<field>_sum`, `_n`, `_min` and `_max` per field, and the column `lastN` orders by there.
   */
  rollup?: { table: string; orderBy: string };
}

const ALL: readonly MetricAggregation[] = [
  'avg',
  'min',
  'max',
  'sum',
  'count',
  'percentile',
  'stddev',
];
// Positions, speeds, throttle, brake and fuel level: neither a sum nor a spread is meaningful.
const NO_SUM: readonly MetricAggregation[] = ['avg', 'min', 'max', 'count', 'percentile'];

/**
 * The gap to the car one place ahead or behind at the same tick (Docs/Specs/live-session-charts.md §1), as the session
 * explorer worked it out (`computeIntervals`): ahead is `mine - theirs`, behind is `theirs - mine`, clamped at 0; a
 * missing gap or neighbour is null. In class the order is `class_position` among cars of the same class (no class is a
 * class of its own). When two cars share a place the higher `car_idx` is the neighbour, as the tick's last sample is.
 */
function neighbourGap(order: 'position' | 'class_position', dir: 'ahead' | 'behind'): string {
  const diff =
    dir === 'ahead' ? 't.gap_to_leader - a.gap_to_leader' : 'a.gap_to_leader - t.gap_to_leader';
  const classOf = (x: string) =>
    `COALESCE((SELECT c.car_class_id FROM session_cars c WHERE c.session_key = ${x}.session_key AND c.car_idx = ${x}.car_idx), -1)`;
  const sameClass = order === 'class_position' ? ` AND ${classOf('a')} = ${classOf('t')}` : '';
  return `(SELECT CASE WHEN ${diff} IS NULL THEN NULL ELSE GREATEST(0, ${diff}) END FROM car_samples a
      WHERE a.session_key = t.session_key AND a.ts = t.ts AND t.${order} > ${dir === 'ahead' ? 1 : 0}
        AND a.${order} = t.${order} ${dir === 'ahead' ? '-' : '+'} 1${sameClass}
      ORDER BY a.car_idx DESC LIMIT 1)`;
}

/**
 * A gap field's rolled-up rows: the stored 0.1-lap points (`car_sample_buckets`, the mean of the raw gaps in each),
 * shaped like a stats table so the rollup readers need no other path. A point has no driver and no time.
 */
function bucketStats(col: string): string {
  return `(SELECT b.session_key, b.car_idx, NULL::text AS driver_id, floor(b.x)::int AS lap,
      floor(b.x * 10)::int % 10 AS sub, NULL::timestamptz AS first_ts, b.${col}::float8 AS ${col}_sum,
      (b.${col} IS NOT NULL)::int AS ${col}_n, b.${col} AS ${col}_min, b.${col} AS ${col}_max
      FROM car_sample_buckets b)`;
}

const gapField = (
  order: 'position' | 'class_position',
  dir: 'ahead' | 'behind',
  col: string,
): FieldSpec => ({
  expr: neighbourGap(order, dir),
  aggregations: NO_SUM,
  rollupTable: bucketStats(col),
});

export const SOURCES: Record<MetricSource, SourceSpec> = {
  laps: {
    table: 'laps',
    orderBy: 't.completed_at',
    fields: {
      lap_time: { expr: 't.lap_time', aggregations: ALL },
      fuel_used: { expr: 't.fuel_used', aggregations: ALL, carData: true },
    },
    filters: ['carClass', 'carIdx', 'driverId', 'stint', 'validForPace', 'validForFuel'],
    stintScoped: true,
    hasCar: true,
    seriesGroups: ['lap', 'stint'],
    firstLast: true,
  },
  stints: {
    table: 'stints',
    orderBy: 't.started_at',
    fields: {
      laps: { expr: 't.laps', aggregations: ALL },
      // An open stint counts up to now.
      duration: {
        expr: 'EXTRACT(EPOCH FROM (COALESCE(t.ended_at, now()) - t.started_at))',
        aggregations: ALL,
      },
    },
    filters: ['carClass', 'carIdx', 'driverId'],
    stintScoped: false,
    hasCar: true,
    seriesGroups: ['stint'],
    firstLast: true,
  },
  pit_stops: {
    table: 'pit_stops',
    orderBy: 't.entered_at',
    fields: {
      duration_s: { expr: 't.duration_s', aggregations: ALL },
      fuel_added: { expr: 't.fuel_added', aggregations: ALL, carData: true },
    },
    filters: ['carClass', 'carIdx', 'driverId'],
    stintScoped: false,
    hasCar: true,
    seriesGroups: ['lap'],
    firstLast: true,
  },
  car_samples: {
    table: 'car_samples',
    orderBy: 't.ts',
    fields: {
      position: { expr: 't.position', aggregations: NO_SUM },
      class_position: { expr: 't.class_position', aggregations: NO_SUM },
      gap_to_leader: { expr: 't.gap_to_leader', aggregations: NO_SUM },
      gap_ahead: gapField('position', 'ahead', 'gap_ahead'),
      gap_behind: gapField('position', 'behind', 'gap_behind'),
      class_gap_ahead: gapField('class_position', 'ahead', 'class_gap_ahead'),
      class_gap_behind: gapField('class_position', 'behind', 'class_gap_behind'),
    },
    filters: ['carClass', 'carIdx', 'driverId'],
    stintScoped: false,
    hasCar: true,
    seriesGroups: ['lap'],
    firstLast: false,
    rollup: { table: 'car_sample_stats', orderBy: 't.first_ts' },
  },
  telemetry_samples: {
    table: 'telemetry_samples',
    orderBy: 't.ts',
    fields: {
      speed: { expr: 't.speed', aggregations: NO_SUM, carData: true },
      throttle: { expr: 't.throttle', aggregations: NO_SUM, carData: true },
      brake: { expr: 't.brake', aggregations: NO_SUM, carData: true },
      fuel_level: { expr: 't.fuel_level', aggregations: NO_SUM, carData: true },
    },
    filters: ['driverId'],
    stintScoped: false,
    hasCar: false,
    seriesGroups: ['lap'],
    firstLast: false,
    rollup: { table: 'telemetry_sample_stats', orderBy: 't.first_ts' },
  },
};

export const SOURCE_NAMES = Object.keys(SOURCES) as MetricSource[];

/** Where a rolled-up session's rows of this field are: the field's own table, else the source's stats table. */
export function rollupTableOf(source: MetricSource, field: string): string | undefined {
  const spec = SOURCES[source];
  return spec.fields[field]?.rollupTable ?? spec.rollup?.table;
}
export const AGGREGATIONS: readonly MetricAggregation[] = ALL;

export const MAX_LAST_N = 1000;
export const MAX_ROLLING = 50;
export const DEFAULT_SERIES_LIMIT = 60;
export const MAX_SERIES_LIMIT = 200;
export const MAX_ID_LENGTH = 200;
