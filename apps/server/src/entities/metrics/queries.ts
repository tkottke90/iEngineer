// Ported from apps/hub-server/src/metrics/queries.ts (Docs/Specs/server-metrics.md).
import type { Pool } from 'pg';
import type { SessionViewer } from '../session-access.js';

export interface SessionSummary {
  sessionKey: string;
  trackName: string | null;
  sessionType: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface TargetCar {
  carIdx: number;
  carNumber: string | null;
  teamName: string | null;
  carClassId: number | null;
  carClassName: string | null;
}

export interface TargetDriver {
  driverId: string;
  driverName: string | null;
  carIdxs: number[];
}

export interface SessionTargets {
  cars: TargetCar[];
  drivers: TargetDriver[];
}

/** The newest sessions, only those bound to the viewer unless they may see all (Docs/Specs/session-bindings.md). */
export async function listSessions(
  pool: Pool,
  limit = 30,
  viewer: SessionViewer = 'all',
): Promise<SessionSummary[]> {
  const values: unknown[] = [Math.min(Math.max(1, Math.trunc(limit)), 200)];
  let where = '';
  if (viewer !== 'all') {
    values.push(viewer.userId);
    where =
      'WHERE EXISTS (SELECT 1 FROM user_sessions us WHERE us.session_key = s.session_key AND us.user_id = $2) ';
  }
  const { rows } = await pool.query(
    `SELECT session_key, track_name, session_type, started_at, ended_at
       FROM sessions s ${where}ORDER BY started_at DESC LIMIT $1`,
    values,
  );
  return rows.map((r) => ({
    sessionKey: r.session_key,
    trackName: r.track_name,
    sessionType: r.session_type,
    startedAt: r.started_at.toISOString(),
    endedAt: r.ended_at ? r.ended_at.toISOString() : null,
  }));
}

/**
 * What a session's metrics can be evaluated for: every car that has a row in
 * any per-car table, and every driver seen in the occupancy timeline. Cars
 * recorded before class storage show with no class.
 */
export async function listSessionTargets(pool: Pool, sessionKey: string): Promise<SessionTargets> {
  const cars = await pool.query(
    `SELECT c.car_idx, sc.car_number, sc.team_name, sc.car_class_id, sc.car_class_name
       FROM (SELECT car_idx FROM car_occupancy WHERE session_key = $1
             UNION SELECT car_idx FROM session_cars WHERE session_key = $1
             UNION SELECT car_idx FROM laps WHERE session_key = $1 AND car_idx >= 0) c
       LEFT JOIN session_cars sc ON sc.session_key = $1 AND sc.car_idx = c.car_idx
      ORDER BY c.car_idx`,
    [sessionKey],
  );
  const drivers = await pool.query(
    `SELECT driver_id, max(driver_name) AS driver_name, array_agg(DISTINCT car_idx ORDER BY car_idx) AS car_idxs
       FROM car_occupancy WHERE session_key = $1 AND driver_id IS NOT NULL
      GROUP BY driver_id ORDER BY max(driver_name), driver_id`,
    [sessionKey],
  );
  return {
    cars: cars.rows.map((r) => ({
      carIdx: r.car_idx,
      carNumber: r.car_number,
      teamName: r.team_name,
      carClassId: r.car_class_id,
      carClassName: r.car_class_name,
    })),
    drivers: drivers.rows.map((r) => ({
      driverId: r.driver_id,
      driverName: r.driver_name,
      carIdxs: r.car_idxs,
    })),
  };
}
