import type {
  ActualsOccupancyInput,
  ActualsStintInput,
  ActualsStopInput,
  ActualsTowInput,
  ActualsTroubleInput,
  ForecastLap,
  TroubleStatus,
} from '@iracing-engineer/types';
import { TROUBLE_STATUSES } from '@iracing-engineer/types';
import type { Pool } from 'pg';

// The reads behind a schedule's actuals (Docs/Specs/schedule-actuals.md §2): one per table, for the Race session and
// the team's car, up to `until` (End race). Raw SQL on the actuals' own pool, never on the live path.

const iso = (d: Date | string | null): string | null =>
  d === null ? null : (d instanceof Date ? d : new Date(d)).toISOString();

/** The newest Race session of a linked subsession, or null before there is one. */
export async function raceSessionOf(pool: Pool, base: string): Promise<string | null> {
  const { rows } = await pool.query<{ session_key: string }>(
    `SELECT session_key FROM sessions
      WHERE session_key LIKE $1 AND session_type = 'Race'
      ORDER BY started_at DESC LIMIT 1`,
    [`${base}:%`],
  );
  return rows[0]?.session_key ?? null;
}

/** The car's stints, each with the laps completed in it (so far, for the open one). */
export async function stintsOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<ActualsStintInput[]> {
  const { rows } = await pool.query<{
    stint_no: number;
    driver_id: string | null;
    started_at: Date;
    ended_at: Date | null;
    laps: string | number;
  }>(
    `SELECT s.stint_no, s.driver_id, s.started_at, s.ended_at,
            coalesce(s.laps, (SELECT count(*) FROM laps l
              WHERE l.session_key = s.session_key AND l.car_idx = s.car_idx
                AND l.completed_at >= s.started_at
                AND (s.ended_at IS NULL OR l.completed_at <= s.ended_at))) AS laps
       FROM stints s
      WHERE s.session_key = $1 AND s.car_idx = $2 AND s.started_at < $3
      ORDER BY s.stint_no`,
    [key, carIdx, until],
  );
  return rows.map((r) => ({
    no: r.stint_no,
    driverId: r.driver_id,
    startedAt: iso(r.started_at)!,
    endedAt: r.ended_at && r.ended_at < until ? iso(r.ended_at) : r.ended_at ? iso(until) : null,
    laps: Number(r.laps),
  }));
}

export async function occupancyOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<ActualsOccupancyInput[]> {
  const { rows } = await pool.query<{
    driver_id: string | null;
    driver_name: string | null;
    started_at: Date;
    ended_at: Date | null;
  }>(
    `SELECT driver_id, driver_name, started_at, ended_at FROM car_occupancy
      WHERE session_key = $1 AND car_idx = $2 AND started_at < $3
      ORDER BY started_at`,
    [key, carIdx, until],
  );
  return rows.map((r) => ({
    driverId: r.driver_id,
    driverName: r.driver_name,
    startedAt: iso(r.started_at)!,
    endedAt: iso(r.ended_at),
  }));
}

export async function stopsOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<ActualsStopInput[]> {
  const { rows } = await pool.query<{
    lap: number | null;
    entered_at: Date;
    exited_at: Date | null;
    duration_s: number | null;
    repair_left_at_entry: number | null;
    opt_repair_left_at_entry: number | null;
  }>(
    `SELECT lap, entered_at, exited_at, duration_s, repair_left_at_entry, opt_repair_left_at_entry
       FROM pit_stops
      WHERE session_key = $1 AND car_idx = $2 AND entered_at < $3
      ORDER BY entered_at`,
    [key, carIdx, until],
  );
  return rows.map((r) => ({
    lap: r.lap,
    enteredAt: iso(r.entered_at)!,
    exitedAt: iso(r.exited_at),
    durationS: r.duration_s,
    repairLeftS: r.repair_left_at_entry,
    optRepairLeftS: r.opt_repair_left_at_entry,
  }));
}

/** When the car was sampled (every few seconds while the session ran): holes are telemetry gaps. */
export async function sampleTimesOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<string[]> {
  const { rows } = await pool.query<{ ts: Date }>(
    `SELECT ts FROM car_samples WHERE session_key = $1 AND car_idx = $2 AND ts < $3 ORDER BY ts`,
    [key, carIdx, until],
  );
  return rows.map((r) => iso(r.ts)!);
}

/**
 * The car's tows: the game's (`hero:tow`, confirmed) and the inferred ones (status changes into and out of `towing`,
 * probable), each from its start to its end.
 */
export async function towsOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<ActualsTowInput[]> {
  const { rows } = await pool.query<{
    ts: Date;
    type: string;
    payload: { phase?: string; from?: string; to?: string } | null;
  }>(
    `SELECT ts, type, payload FROM race_events
      WHERE session_key = $1 AND car_idx = $2 AND ts < $3
        AND (type = 'hero:tow'
          OR (type LIKE '%:status_change' AND (payload->>'to' = 'towing' OR payload->>'from' = 'towing')))
      ORDER BY ts`,
    [key, carIdx, until],
  );
  const tows: ActualsTowInput[] = [];
  const open: { confirmed: ActualsTowInput | null; probable: ActualsTowInput | null } = {
    confirmed: null,
    probable: null,
  };
  for (const r of rows) {
    const confirmed = r.type === 'hero:tow';
    const starts = confirmed ? r.payload?.phase === 'start' : r.payload?.to === 'towing';
    const slot = confirmed ? 'confirmed' : 'probable';
    if (starts) {
      const tow = { startedAt: iso(r.ts)!, endedAt: null, confirmed };
      tows.push(tow);
      open[slot] = tow;
    } else if (open[slot]) {
      open[slot]!.endedAt = iso(r.ts);
      open[slot] = null;
    }
  }
  return tows;
}

/** When the car's latest pit entry was, if no exit followed it: the stop under way, which `pit_stops` lacks. */
export async function openPitEntryOf(
  pool: Pool,
  key: string,
  carIdx: number,
): Promise<string | null> {
  const { rows } = await pool.query<{ ts: Date; type: string }>(
    `SELECT ts, type FROM race_events
      WHERE session_key = $1 AND car_idx = $2 AND (type LIKE '%:pit_entry' OR type LIKE '%:pit_exit')
      ORDER BY ts DESC LIMIT 1`,
    [key, carIdx],
  );
  const last = rows[0];
  return last && last.type.endsWith(':pit_entry') ? iso(last.ts) : null;
}

/** The car's laps in the Race session up to `until`, for the working lap time (Docs/Specs/schedule-forecast.md §1). */
export async function lapsOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<ForecastLap[]> {
  const { rows } = await pool.query<{
    lap: number;
    lap_time: number | string | null;
    valid_for_pace: boolean | null;
    completed_at: Date;
  }>(
    `SELECT lap, lap_time, valid_for_pace, completed_at FROM laps
      WHERE session_key = $1 AND car_idx = $2 AND completed_at < $3
      ORDER BY lap`,
    [key, carIdx, until],
  );
  return rows.map((r) => ({
    lap: r.lap,
    // Stored in seconds.
    lapTimeMs: r.lap_time === null ? null : Number(r.lap_time) * 1000,
    validForPace: r.valid_for_pace === true,
    completedAt: iso(r.completed_at)!,
  }));
}

/** When the Race session started, and when it is due to end (null until a frame said). */
export async function raceTimesOf(
  pool: Pool,
  key: string,
): Promise<{ startedAt: string; plannedEndAt: string | null } | null> {
  const { rows } = await pool.query<{ started_at: Date; planned_end_at: Date | null }>(
    `SELECT started_at, planned_end_at FROM sessions WHERE session_key = $1`,
    [key],
  );
  const row = rows[0];
  return row ? { startedAt: iso(row.started_at)!, plannedEndAt: iso(row.planned_end_at) } : null;
}

/** When the car's incident count rose (Docs/Specs/schedule-off-plan.md §1): only a member's own car reports it. */
export async function incidentCountsOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<{ ts: string }[]> {
  const { rows } = await pool.query<{ ts: Date }>(
    `SELECT ts FROM car_incidents
      WHERE session_key = $1 AND car_idx = $2 AND ts < $3 AND delta > 0
      ORDER BY ts`,
    [key, carIdx, until],
  );
  return rows.map((r) => ({ ts: iso(r.ts)! }));
}

const isTrouble = (status: unknown): status is TroubleStatus =>
  TROUBLE_STATUSES.includes(status as TroubleStatus);

/**
 * The car's trouble running, from its status changes, as intervals: entering a trouble status closes any open one and
 * opens its own; leaving them closes it.
 */
export async function troublesOf(
  pool: Pool,
  key: string,
  carIdx: number,
  until: Date,
): Promise<ActualsTroubleInput[]> {
  const { rows } = await pool.query<{ ts: Date; payload: { to?: unknown } | null }>(
    `SELECT ts, payload FROM race_events
      WHERE session_key = $1 AND car_idx = $2 AND ts < $3 AND type LIKE '%:status_change'
      ORDER BY ts`,
    [key, carIdx, until],
  );
  const troubles: ActualsTroubleInput[] = [];
  let open: ActualsTroubleInput | null = null;
  for (const r of rows) {
    const at = iso(r.ts)!;
    if (open) {
      open.endedAt = at;
      open = null;
    }
    const to = r.payload?.to;
    if (isTrouble(to)) {
      open = { status: to, startedAt: at, endedAt: null };
      troubles.push(open);
    }
  }
  return troubles;
}
