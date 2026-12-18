// Ported from apps/hub-server/src/explorer/queries.ts (Docs/Specs/server-explorer-feed.md).
import type { Pool } from 'pg';
import type {
  ExplorerCarSeries,
  ExplorerLap,
  ExplorerOccupancy,
  ExplorerPitStop,
  ExplorerStint,
} from '@iracing-engineer/types';
import type { RawSample } from '../../utils/explorer-series.utils.js';

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Rows written before multi-driver tracking carry car_idx -1 and cannot be placed on a car. */
export async function readLaps(pool: Pool, sessionKey: string): Promise<ExplorerLap[]> {
  const { rows } = await pool.query(
    `SELECT car_idx, lap, driver_id, lap_time, fuel_used, valid_for_pace, exclusions
       FROM laps WHERE session_key = $1 AND car_idx >= 0 ORDER BY car_idx, lap`,
    [sessionKey],
  );
  return rows.map((r) => {
    const flags: ExplorerLap['flags'] = [];
    const ex: string[] = r.exclusions ?? [];
    if (ex.includes('in_lap')) flags.push('in_lap');
    if (ex.includes('out_lap')) flags.push('out_lap');
    if (r.valid_for_pace === false) flags.push('invalid');
    return {
      carIdx: r.car_idx,
      lap: r.lap,
      stintNo: null,
      lapInStint: null,
      driverId: r.driver_id,
      lapTime: num(r.lap_time),
      fuelUsed: num(r.fuel_used),
      flags,
    };
  });
}

export async function readStints(pool: Pool, sessionKey: string): Promise<ExplorerStint[]> {
  const { rows } = await pool.query(
    `SELECT car_idx, stint_no, driver_id, started_at, ended_at, start_lap, end_lap
       FROM stints WHERE session_key = $1 ORDER BY car_idx, stint_no`,
    [sessionKey],
  );
  return rows.map((r) => ({
    carIdx: r.car_idx,
    stintNo: r.stint_no,
    driverId: r.driver_id,
    startedAt: r.started_at.toISOString(),
    endedAt: iso(r.ended_at),
    startLap: num(r.start_lap),
    endLap: num(r.end_lap),
  }));
}

export async function readOccupancy(pool: Pool, sessionKey: string): Promise<ExplorerOccupancy[]> {
  const { rows } = await pool.query(
    `SELECT car_idx, driver_id, driver_name, started_at, ended_at, mid_stint
       FROM car_occupancy WHERE session_key = $1 ORDER BY car_idx, started_at`,
    [sessionKey],
  );
  return rows.map((r) => ({
    carIdx: r.car_idx,
    driverId: r.driver_id,
    driverName: r.driver_name,
    startedAt: r.started_at.toISOString(),
    endedAt: iso(r.ended_at),
    midStint: r.mid_stint,
  }));
}

export async function readPitStops(pool: Pool, sessionKey: string): Promise<ExplorerPitStop[]> {
  const { rows } = await pool.query(
    `SELECT car_idx, driver_id, lap, entered_at, duration_s, fuel_added, repair_left_at_entry
       FROM pit_stops WHERE session_key = $1 AND car_idx >= 0 ORDER BY car_idx, entered_at`,
    [sessionKey],
  );
  return rows.map((r) => ({
    carIdx: r.car_idx,
    driverId: r.driver_id,
    lap: r.lap,
    enteredAt: r.entered_at.toISOString(),
    durationS: Number(r.duration_s),
    fuelAdded: num(r.fuel_added),
    repairLeftAtEntry: num(r.repair_left_at_entry),
  }));
}

/** car_idx -> car_class_id, for class-order intervals. */
export async function readCarClasses(
  pool: Pool,
  sessionKey: string,
): Promise<Map<number, number | null>> {
  const { rows } = await pool.query(
    `SELECT car_idx, car_class_id FROM session_cars WHERE session_key = $1`,
    [sessionKey],
  );
  return new Map(rows.map((r) => [r.car_idx as number, num(r.car_class_id)]));
}

export interface SampleRange {
  min: number;
  max: number;
}

/** First and last sample time of a session, as epoch ms; null when it has none. */
export async function readSampleRange(pool: Pool, sessionKey: string): Promise<SampleRange | null> {
  const { rows } = await pool.query(
    `SELECT min(ts) AS lo, max(ts) AS hi FROM car_samples WHERE session_key = $1`,
    [sessionKey],
  );
  const r = rows[0];
  return r?.lo ? { min: r.lo.getTime(), max: r.hi.getTime() } : null;
}

/**
 * Samples with `after < ts <= upTo` (epoch ms), ordered by tick. The caller
 * chunks the time range so each read fits the pool's statement timeout.
 */
export async function readSamples(
  pool: Pool,
  sessionKey: string,
  after: number,
  upTo: number,
  carClasses: Map<number, number | null>,
): Promise<RawSample[]> {
  const { rows } = await pool.query(
    `SELECT ts, car_idx, lap, lap_dist_pct, position, class_position, gap_to_leader
       FROM car_samples
      WHERE session_key = $1 AND ts > $2 AND ts <= $3
      ORDER BY ts, car_idx`,
    [sessionKey, new Date(after), new Date(upTo)],
  );
  return rows.map((r) => ({
    ts: r.ts.getTime(),
    carIdx: r.car_idx,
    lap: num(r.lap),
    lapDistPct: num(r.lap_dist_pct),
    position: num(r.position),
    classPosition: num(r.class_position),
    gapToLeader: num(r.gap_to_leader),
    carClassId: carClasses.get(r.car_idx) ?? null,
  }));
}

/** Whether a session's samples have rolled up (Docs/Specs/data-retention.md): its series then come from the rollups. */
export async function readRolledUp(pool: Pool, sessionKey: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT samples_rolled_up_at IS NOT NULL AS rolled FROM sessions WHERE session_key = $1`,
    [sessionKey],
  );
  return rows[0]?.rolled === true;
}

/** Cars read per query, so a long session's points fit the statement timeout. */
const SERIES_CARS_PER_READ = 10;

/** A rolled-up session's series: each car's stored 0.1-lap points, in order. Null stays null. */
export async function readSeries(pool: Pool, sessionKey: string): Promise<ExplorerCarSeries[]> {
  const { rows: cars } = await pool.query(
    `SELECT DISTINCT car_idx FROM car_sample_buckets WHERE session_key = $1 ORDER BY car_idx`,
    [sessionKey],
  );
  const carIdxs: number[] = cars.map((r: { car_idx: number }) => r.car_idx);
  const series: ExplorerCarSeries[] = [];
  for (let i = 0; i < carIdxs.length; i += SERIES_CARS_PER_READ) {
    const batch = carIdxs.slice(i, i + SERIES_CARS_PER_READ);
    const { rows } = await pool.query(
      `SELECT car_idx, x, position, class_position, gap_to_leader, gap_ahead, gap_behind, ahead_car_idx, behind_car_idx,
              class_gap_ahead, class_gap_behind, class_ahead_car_idx, class_behind_car_idx
         FROM car_sample_buckets WHERE session_key = $1 AND car_idx = ANY($2::int[])
        ORDER BY car_idx, seq`,
      [sessionKey, batch],
    );
    for (const carIdx of batch) {
      series.push({
        carIdx,
        points: rows
          .filter((r) => r.car_idx === carIdx)
          .map((r) => ({
            x: Number(r.x),
            position: num(r.position),
            classPosition: num(r.class_position),
            gapToLeader: num(r.gap_to_leader),
            gapAhead: num(r.gap_ahead),
            gapBehind: num(r.gap_behind),
            aheadCarIdx: num(r.ahead_car_idx),
            behindCarIdx: num(r.behind_car_idx),
            classGapAhead: num(r.class_gap_ahead),
            classGapBehind: num(r.class_gap_behind),
            classAheadCarIdx: num(r.class_ahead_car_idx),
            classBehindCarIdx: num(r.class_behind_car_idx),
          })),
      });
    }
  }
  return series;
}

