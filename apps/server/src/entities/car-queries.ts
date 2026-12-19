// Ported from apps/hub-server/src/cars/queries.ts (Docs/Specs/server-driving-time.md).
import type { Pool } from 'pg';

export interface DrivingTime {
  /** null = time when nobody could be identified. */
  driverId: string | null;
  driverName: string | null;
  seconds: number;
  stints: number;
  laps: number;
}

/**
 * How long each driver has had a car, from the occupancy timeline (an open
 * occupancy counts up to `asOf`). The basis for minimum-participation tracking.
 */
export async function drivingTimeByDriver(
  pool: Pool,
  sessionKey: string,
  carIdx: number,
  asOf: Date = new Date(),
): Promise<DrivingTime[]> {
  const { rows } = await pool.query(
    `SELECT o.driver_id, o.driver_name, o.seconds,
            (SELECT count(*) FROM stints s
              WHERE s.session_key = $1 AND s.car_idx = $2
                AND s.driver_id IS NOT DISTINCT FROM o.driver_id) AS stints,
            (SELECT count(*) FROM laps l
              WHERE l.session_key = $1 AND l.car_idx = $2
                AND l.driver_id IS NOT DISTINCT FROM o.driver_id) AS laps
       FROM (
         SELECT driver_id, max(driver_name) AS driver_name,
                sum(extract(epoch FROM (coalesce(ended_at, $3) - started_at))) AS seconds
           FROM car_occupancy
          WHERE session_key = $1 AND car_idx = $2
          GROUP BY driver_id
       ) o
      ORDER BY o.seconds DESC`,
    [sessionKey, carIdx, asOf],
  );
  return rows.map((r) => ({
    driverId: r.driver_id,
    driverName: r.driver_name,
    seconds: Number(r.seconds),
    stints: Number(r.stints),
    laps: Number(r.laps),
  }));
}
