import type { Pool } from 'pg';
import type { ExploreMarker, ExploreMarkerKind } from '@iracing-engineer/types';
import { newParams, type Params } from '../../utils/metrics-query.utils.js';

/** The axes markers are placed along (Docs/Specs/live-session-charts.md §1). */
export type MarkerAxis = 'lap' | 'lapDistance';

/**
 * Where a car was on the lap-distance axis at a moment: its last raw sample at or before it, else (once rolled up) its
 * last tenth-of-a-lap stats row, else the lap the marker falls back to. Laps plus tenths, as the axis's buckets are.
 */
function placeByTime(alias: string, time: string, lap: string): string {
  return `COALESCE(
      (SELECT c.lap + floor(c.lap_dist_pct * 10) / 10.0 FROM car_samples c
        WHERE c.session_key = ${alias}.session_key AND c.car_idx = ${alias}.car_idx AND c.ts <= ${time}
          AND c.lap >= 0 AND c.lap_dist_pct IS NOT NULL ORDER BY c.ts DESC LIMIT 1),
      (SELECT st.lap + st.sub / 10.0 FROM car_sample_stats st
        WHERE st.session_key = ${alias}.session_key AND st.car_idx = ${alias}.car_idx AND st.first_ts <= ${time}
          AND st.lap >= 0 AND st.sub >= 0 ORDER BY st.first_ts DESC LIMIT 1),
      ${lap})`;
}

/** Each session to its own cars: `(a.session_key = $1 AND a.car_idx = ANY($2::int[])) OR ...`. */
function carsClause(
  alias: string,
  cars: ReadonlyMap<string, readonly number[]>,
  { param }: Params,
): string {
  const each = [...cars].map(
    ([key, list]) =>
      `(${alias}.session_key = ${param(key)} AND ${alias}.car_idx = ANY(${param([...list])}::int[]))`,
  );
  return `(${each.join(' OR ')})`;
}

interface Built {
  text: string;
  values: unknown[];
}

/** The SELECT for one kind of marker, giving `session_key`, `car_idx`, `x` and the label's value `v`. */
export function markerQuery(
  kind: ExploreMarkerKind,
  cars: ReadonlyMap<string, readonly number[]>,
  axis: MarkerAxis,
): Built {
  const params = newParams();
  const x = (alias: string, time: string, lap: string) =>
    axis === 'lapDistance' ? placeByTime(alias, time, lap) : lap;
  switch (kind) {
    case 'pits':
      return {
        text: `SELECT p.session_key, p.car_idx, ${x('p', 'p.entered_at', 'p.lap')} AS x, p.duration_s AS v
          FROM pit_stops p WHERE ${carsClause('p', cars, params)} ORDER BY x`,
        values: params.values,
      };
    case 'stints':
      return {
        text: `SELECT s.session_key, s.car_idx, ${x('s', 's.started_at', 's.start_lap')} AS x, s.stint_no AS v
          FROM stints s WHERE ${carsClause('s', cars, params)} ORDER BY x`,
        values: params.values,
      };
    case 'drivers': {
      // A new driver: every occupant after the car's first. On the lap axis, the last lap the car had completed then.
      const lap = `(SELECT max(l.lap) FROM laps l WHERE l.session_key = o.session_key AND l.car_idx = o.car_idx
          AND l.completed_at <= o.started_at)`;
      return {
        text: `SELECT o.session_key, o.car_idx, ${x('o', 'o.started_at', lap)} AS x, COALESCE(o.driver_name, o.driver_id) AS v
          FROM car_occupancy o WHERE ${carsClause('o', cars, params)}
            AND o.started_at > (SELECT min(o2.started_at) FROM car_occupancy o2
              WHERE o2.session_key = o.session_key AND o2.car_idx = o.car_idx)
          ORDER BY x`,
        values: params.values,
      };
    }
  }
}

function labelOf(kind: ExploreMarkerKind, v: unknown): string {
  switch (kind) {
    case 'pits':
      return v === null || v === undefined ? 'Pit' : `Pit · ${Number(v).toFixed(1)} s`;
    case 'stints':
      return `Stint ${String(v)}`;
    case 'drivers':
      return `Driver: ${v === null || v === undefined ? 'unknown' : String(v)}`;
  }
}

/** The markers of these kinds for each session's cars. A marker with no place on the axis is left out. */
export async function readMarkers(
  pool: Pick<Pool, 'query'>,
  kinds: readonly ExploreMarkerKind[],
  cars: ReadonlyMap<string, readonly number[]>,
  axis: MarkerAxis,
): Promise<ExploreMarker[]> {
  if (cars.size === 0) return [];
  const sets = await Promise.all(
    kinds.map(async (kind) => {
      const built = markerQuery(kind, cars, axis);
      const { rows } = await pool.query(built.text, built.values);
      return rows
        .filter((r) => r.x !== null && r.x !== undefined)
        .map((r) => ({
          kind,
          sessionKey: String(r.session_key),
          carIdx: Number(r.car_idx),
          x: Number(r.x),
          label: labelOf(kind, r.v),
        }));
    }),
  );
  return sets.flat().sort((a, b) => a.x - b.x);
}
