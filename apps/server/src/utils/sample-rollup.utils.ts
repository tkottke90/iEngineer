import type { ExplorerCarSeries } from '@iracing-engineer/types';
import { bucketKey } from './explorer-series.utils.js';

/** The explorer's cache resolution, in laps: a rolled-up session keeps exactly the points it draws. */
export const ROLLUP_BUCKET_LAPS = 0.1;

/** `car_sample_buckets` columns, in the order `bucketRows` gives them. */
export const BUCKET_COLUMNS = [
  'session_key',
  'car_idx',
  'seq',
  'bucket',
  'x',
  'position',
  'class_position',
  'gap_to_leader',
  'gap_ahead',
  'gap_behind',
  'ahead_car_idx',
  'behind_car_idx',
  'class_gap_ahead',
  'class_gap_behind',
  'class_ahead_car_idx',
  'class_behind_car_idx',
] as const;

/**
 * A session's explorer series as `car_sample_buckets` rows (Docs/Specs/data-retention.md §1): each car's points in
 * order (`seq`), with their bucket. A car's x can go back, so a bucket can repeat; `seq` keeps them apart.
 */
export function bucketRows(sessionKey: string, series: readonly ExplorerCarSeries[]): unknown[][] {
  return series.flatMap(({ carIdx, points }) =>
    points.map((p, seq) => [
      sessionKey,
      carIdx,
      seq,
      bucketKey(p.x, ROLLUP_BUCKET_LAPS),
      p.x,
      p.position,
      p.classPosition,
      p.gapToLeader,
      p.gapAhead,
      p.gapBehind,
      p.aheadCarIdx,
      p.behindCarIdx,
      p.classGapAhead,
      p.classGapBehind,
      p.classAheadCarIdx,
      p.classBehindCarIdx,
    ]),
  );
}

/** One `GROUP BY` key part per stats row: a car's lap and tenth of a lap (-1 when unknown) and its driver ('' unknown). */
const STATS_GROUP = `car_idx, coalesce(lap, -1), coalesce(floor(lap_dist_pct * 10)::int, -1), coalesce(driver_id, '')`;

/**
 * count, sum, min and max of one sample column, as `<col>_sum, <col>_n, <col>_min, <col>_max`. The sum is double
 * precision (a `real` column's own sum would round); min and max keep the column's type, so they read back as raw.
 */
const stats = (col: string) => `sum(${col}::float8), count(${col}), min(${col}), max(${col})`;
const statColumns = (col: string) => [`${col}_sum`, `${col}_n`, `${col}_min`, `${col}_max`];

function statsInsert(target: string, source: string, fields: readonly string[]): string {
  const columns = [
    'session_key',
    'car_idx',
    'lap',
    'sub',
    'driver_key',
    'driver_id',
    'first_ts',
    ...fields.flatMap(statColumns),
  ];
  return `INSERT INTO ${target} (${columns.join(', ')})
    SELECT session_key, ${STATS_GROUP}, max(driver_id), min(ts), ${fields.map(stats).join(', ')}
      FROM ${source} WHERE session_key = $1
     GROUP BY session_key, ${STATS_GROUP}`;
}

/** Fills `car_sample_stats` for one session (`$1`) from its raw `car_samples`. */
export const CAR_STATS_SQL = statsInsert('car_sample_stats', 'car_samples', [
  'position',
  'class_position',
  'gap_to_leader',
]);

/** Fills `telemetry_sample_stats` for one session (`$1`) from its raw `telemetry_samples`. */
export const TELEMETRY_STATS_SQL = statsInsert('telemetry_sample_stats', 'telemetry_samples', [
  'speed',
  'throttle',
  'brake',
  'fuel_level',
]);
