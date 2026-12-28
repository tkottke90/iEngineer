import type { Pool } from 'pg';
import type {
  CarSample,
  CarStartRecord,
  IncidentRecord,
  OccupancyRecord,
  PersistRecord,
  RaceEventRecord,
  SessionCarRecord,
  SessionEndRecord,
  SessionPlannedEndRecord,
  SessionStartRecord,
  StintRecord,
  TelemetrySample,
  UserSessionRecord,
} from '../types/persist-records.js';
import type { CarLapRecord, CarPitStopRecord } from '@iracing-engineer/types';

/**
 * Keeps the last row per key. An upsert that meets one key twice in a single
 * INSERT fails with a cardinality violation (SQLSTATE 21000), which the queue
 * would treat as an availability error and retry forever. A batch can hold
 * both the open and the close of one stint, or a lap written twice.
 */
function lastPerKey<T>(rows: T[], key: (row: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const r of rows) byKey.set(key(r), r);
  return [...byKey.values()];
}

/**
 * Writes a mixed batch in one transaction, grouped by table in an order that
 * keeps session rows ahead of the rows that reference them.
 */
export function createPgWriter(pool: Pool) {
  return async function writeBatch(batch: PersistRecord[]): Promise<void> {
    const starts: SessionStartRecord[] = [];
    const ends: SessionEndRecord[] = [];
    const laps: CarLapRecord[] = [];
    const stops: CarPitStopRecord[] = [];
    const occupancy: OccupancyRecord[] = [];
    const plannedEnds: SessionPlannedEndRecord[] = [];
    const stints: StintRecord[] = [];
    const incidents: IncidentRecord[] = [];
    const raceEvents: RaceEventRecord[] = [];
    const sessionCars: SessionCarRecord[] = [];
    const carStarts: CarStartRecord[] = [];
    const userSessions: UserSessionRecord[] = [];
    const samples: TelemetrySample[] = [];
    const carSamples: CarSample[] = [];
    for (const r of batch) {
      if (r.kind === 'session_start') starts.push(r);
      else if (r.kind === 'session_end') ends.push(r);
      else if (r.kind === 'session_planned_end') plannedEnds.push(r);
      else if (r.kind === 'lap') laps.push(r.record);
      else if (r.kind === 'pit_stop') stops.push(r.record);
      else if (r.kind === 'occupancy') occupancy.push(r);
      else if (r.kind === 'stint') stints.push(r);
      else if (r.kind === 'incident') incidents.push(r);
      else if (r.kind === 'session_car') sessionCars.push(r);
      else if (r.kind === 'race_event') raceEvents.push(r);
      else if (r.kind === 'car_start') carStarts.push(r);
      else if (r.kind === 'user_session') userSessions.push(r);
      else if (r.kind === 'car_sample') carSamples.push(r.sample);
      else samples.push(r.sample);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const s of starts) {
        await client.query(
          `INSERT INTO sessions (session_key, sub_session_id, session_id, session_num, track_name, car_name, session_type, started_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0))
           ON CONFLICT (session_key) DO UPDATE SET
             sub_session_id = COALESCE(EXCLUDED.sub_session_id, sessions.sub_session_id),
             session_id = COALESCE(EXCLUDED.session_id, sessions.session_id),
             session_num = COALESCE(EXCLUDED.session_num, sessions.session_num),
             track_name = COALESCE(EXCLUDED.track_name, sessions.track_name),
             car_name = COALESCE(EXCLUDED.car_name, sessions.car_name),
             session_type = COALESCE(EXCLUDED.session_type, sessions.session_type),
             started_at = LEAST(sessions.started_at, EXCLUDED.started_at),
             ended_at = NULL`,
          [
            s.sessionKey,
            s.subSessionId,
            s.sessionId,
            s.sessionNum,
            s.trackName,
            s.carName,
            s.sessionType,
            s.startedAt,
          ],
        );
      }
      if (laps.length) {
        const { text, values } = multiInsert(
          'laps',
          [
            'session_key',
            'car_idx',
            'driver_id',
            'lap',
            'lap_time',
            'fuel_start',
            'fuel_end',
            'fuel_used',
            'valid_for_fuel',
            'valid_for_pace',
            'exclusions',
            'completed_at',
          ],
          lastPerKey(laps, (l) => `${l.sessionKey}|${l.carIdx}|${l.lap}`).map((l) => [
            l.sessionKey,
            l.carIdx,
            l.driverId,
            l.lap,
            l.lapTime,
            l.fuelStart,
            l.fuelEnd,
            l.fuelUsed,
            l.validForFuel,
            l.validForPace,
            l.exclusions,
            new Date(l.completedAt),
          ]),
          `ON CONFLICT (session_key, car_idx, lap) DO UPDATE SET
             driver_id = EXCLUDED.driver_id, lap_time = EXCLUDED.lap_time, fuel_start = EXCLUDED.fuel_start, fuel_end = EXCLUDED.fuel_end,
             fuel_used = EXCLUDED.fuel_used, valid_for_fuel = EXCLUDED.valid_for_fuel,
             valid_for_pace = EXCLUDED.valid_for_pace, exclusions = EXCLUDED.exclusions,
             completed_at = EXCLUDED.completed_at`,
        );
        await client.query(text, values);
      }
      if (stops.length) {
        const { text, values } = multiInsert(
          'pit_stops',
          [
            'session_key',
            'car_idx',
            'driver_id',
            'lap',
            'entered_at',
            'exited_at',
            'duration_s',
            'fuel_before',
            'fuel_after',
            'fuel_added',
            'serviced',
            'repair_left_at_entry',
            'opt_repair_left_at_entry',
          ],
          lastPerKey(stops, (p) => `${p.sessionKey}|${p.carIdx}|${p.enteredAt}`).map((p) => [
            p.sessionKey,
            p.carIdx,
            p.driverId,
            p.lap,
            new Date(p.enteredAt),
            new Date(p.exitedAt),
            p.durationS,
            p.fuelBefore,
            p.fuelAfter,
            p.fuelAdded,
            p.serviced,
            p.repairLeftAtEntry,
            p.optRepairLeftAtEntry,
          ]),
          'ON CONFLICT (session_key, car_idx, entered_at) DO NOTHING',
        );
        await client.query(text, values);
      }
      if (samples.length) {
        const { text, values } = multiInsert(
          'telemetry_samples',
          [
            'session_key',
            'car_idx',
            'driver_id',
            'ts',
            'session_time',
            'lap',
            'lap_dist_pct',
            'speed',
            'gear',
            'rpm',
            'throttle',
            'brake',
            'fuel_level',
            'on_pit_road',
          ],
          samples.map((s) => [
            s.sessionKey,
            s.carIdx,
            s.driverId,
            new Date(s.ts),
            s.sessionTime,
            s.lap,
            s.lapDistPct,
            s.speed,
            s.gear,
            s.rpm,
            s.throttle,
            s.brake,
            s.fuelLevel,
            s.onPitRoad,
          ]),
          'ON CONFLICT (session_key, car_idx, ts) DO NOTHING',
        );
        await client.query(text, values);
      }
      if (sessionCars.length) {
        const { text, values } = multiInsert(
          'session_cars',
          ['session_key', 'car_idx', 'car_class_id', 'car_class_name', 'car_number', 'team_name'],
          lastPerKey(sessionCars, (c) => `${c.sessionKey}|${c.carIdx}`).map((c) => [
            c.sessionKey,
            c.carIdx,
            c.carClassId,
            c.carClassName,
            c.carNumber,
            c.teamName,
          ]),
          `ON CONFLICT (session_key, car_idx) DO UPDATE SET
             car_class_id = EXCLUDED.car_class_id, car_class_name = EXCLUDED.car_class_name,
             car_number = EXCLUDED.car_number, team_name = EXCLUDED.team_name`,
        );
        await client.query(text, values);
      }
      // After the car rows, so a start met in the same batch has its row. The first stored start stands.
      for (const c of carStarts) {
        await client.query(
          `UPDATE session_cars SET start_class_position = $3, start_lap = $4
           WHERE session_key = $1 AND car_idx = $2 AND start_class_position IS NULL`,
          [c.sessionKey, c.carIdx, c.classPosition, c.lap],
        );
      }
      // After the batch's session rows, so a session's first binding meets its foreign key.
      if (userSessions.length) {
        const { text, values } = multiInsert(
          'user_sessions',
          ['user_id', 'session_key', 'source', 'car_idx'],
          lastPerKey(userSessions, (u) => `${u.userId}|${u.sessionKey}|${u.source}`).map((u) => [
            u.userId,
            u.sessionKey,
            u.source,
            u.carIdx,
          ]),
          'ON CONFLICT (user_id, session_key, source) DO NOTHING',
        );
        await client.query(text, values);
      }
      if (occupancy.length) {
        const { text, values } = multiInsert(
          'car_occupancy',
          [
            'session_key',
            'car_idx',
            'driver_id',
            'driver_name',
            'started_at',
            'ended_at',
            'mid_stint',
          ],
          lastPerKey(occupancy, (o) => `${o.sessionKey}|${o.carIdx}|${o.startedAt}`).map((o) => [
            o.sessionKey,
            o.carIdx,
            o.driverId,
            o.driverName,
            new Date(o.startedAt),
            o.endedAt === null ? null : new Date(o.endedAt),
            o.midStint,
          ]),
          `ON CONFLICT (session_key, car_idx, started_at) DO UPDATE SET
             driver_id = EXCLUDED.driver_id, driver_name = EXCLUDED.driver_name,
             ended_at = EXCLUDED.ended_at, mid_stint = EXCLUDED.mid_stint`,
        );
        await client.query(text, values);
      }
      if (stints.length) {
        const { text, values } = multiInsert(
          'stints',
          [
            'session_key',
            'car_idx',
            'stint_no',
            'driver_id',
            'started_at',
            'ended_at',
            'start_lap',
            'end_lap',
            'laps',
            'closed_reason',
          ],
          lastPerKey(stints, (t) => `${t.sessionKey}|${t.carIdx}|${t.stintNo}`).map((t) => [
            t.sessionKey,
            t.carIdx,
            t.stintNo,
            t.driverId,
            new Date(t.startedAt),
            t.endedAt === null ? null : new Date(t.endedAt),
            t.startLap,
            t.endLap,
            t.laps,
            t.closedReason,
          ]),
          `ON CONFLICT (session_key, car_idx, stint_no) DO UPDATE SET
             driver_id = EXCLUDED.driver_id, started_at = EXCLUDED.started_at,
             ended_at = EXCLUDED.ended_at, start_lap = EXCLUDED.start_lap,
             end_lap = EXCLUDED.end_lap, laps = EXCLUDED.laps,
             closed_reason = EXCLUDED.closed_reason`,
        );
        await client.query(text, values);
      }
      if (incidents.length) {
        const { text, values } = multiInsert(
          'car_incidents',
          ['session_key', 'car_idx', 'driver_id', 'ts', 'lap', 'delta', 'source'],
          incidents.map((i) => [
            i.sessionKey,
            i.carIdx,
            i.driverId,
            new Date(i.ts),
            i.lap,
            i.delta,
            i.source,
          ]),
          'ON CONFLICT (session_key, car_idx, ts, source) DO NOTHING',
        );
        await client.query(text, values);
      }
      if (raceEvents.length) {
        const { text, values } = multiInsert(
          'race_events',
          [
            'session_key',
            'ts',
            'type',
            'session_time',
            'lap',
            'lap_dist_pct',
            'car_idx',
            'payload',
          ],
          raceEvents.map((e) => [
            e.sessionKey,
            new Date(e.ts),
            e.type,
            e.sessionTime,
            e.lap,
            e.lapDistPct,
            e.carIdx,
            JSON.stringify(e.payload),
          ]),
        );
        await client.query(text, values);
      }
      if (carSamples.length) {
        const { text, values } = multiInsert(
          'car_samples',
          [
            'session_key',
            'car_idx',
            'ts',
            'driver_id',
            'lap',
            'lap_dist_pct',
            'position',
            'class_position',
            'gap_to_leader',
            'on_pit_road',
            'track_surface',
          ],
          carSamples.map((c) => [
            c.sessionKey,
            c.carIdx,
            new Date(c.ts),
            c.driverId,
            c.lap,
            c.lapDistPct,
            c.position,
            c.classPosition,
            c.gapToLeader,
            c.onPitRoad,
            c.trackSurface,
          ]),
          'ON CONFLICT (session_key, car_idx, ts) DO NOTHING',
        );
        await client.query(text, values);
      }
      for (const e of ends) {
        await client.query(
          'UPDATE sessions SET ended_at = to_timestamp($2 / 1000.0) WHERE session_key = $1',
          [e.sessionKey, e.endedAt],
        );
      }
      // Set once: a restart may send it again for the same session.
      for (const e of plannedEnds) {
        await client.query(
          'UPDATE sessions SET planned_end_at = COALESCE(planned_end_at, to_timestamp($2 / 1000.0)) WHERE session_key = $1',
          [e.sessionKey, e.plannedEndAt],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };
}

/** Build `INSERT INTO t (cols) VALUES ($1,…),(…) <suffix>`. */
export function multiInsert(
  table: string,
  columns: string[],
  rows: unknown[][],
  suffix = '',
): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const tuples = rows.map((row) => {
    const ph = row.map((v) => {
      values.push(v);
      return `$${values.length}`;
    });
    return `(${ph.join(', ')})`;
  });
  return {
    text: `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')} ${suffix}`.trim(),
    values,
  };
}

/**
 * Delete raw samples older than `days`, but only of sessions whose samples have rolled up (Docs/Specs/data-retention.md
 * §2), and of no session at all (nothing reads those). Returns rows deleted.
 */
export async function applyRetention(pool: Pool, days: number): Promise<number> {
  let deleted = 0;
  for (const table of ['telemetry_samples', 'car_samples']) {
    const res = await pool.query(
      `DELETE FROM ${table} WHERE ts < now() - make_interval(days => $1)
         AND (session_key IN (SELECT session_key FROM sessions WHERE samples_rolled_up_at IS NOT NULL)
              OR session_key NOT IN (SELECT session_key FROM sessions))`,
      [days],
    );
    deleted += res.rowCount ?? 0;
  }
  return deleted;
}

/** Sessions holding samples older than `days` that have not rolled up: retention keeps them, and says so. */
export async function unrolledPastRetention(pool: Pool, days: number): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT s.session_key FROM sessions s
      WHERE s.samples_rolled_up_at IS NULL
        AND (EXISTS (SELECT 1 FROM car_samples c WHERE c.session_key = s.session_key AND c.ts < now() - make_interval(days => $1))
             OR EXISTS (SELECT 1 FROM telemetry_samples t WHERE t.session_key = s.session_key AND t.ts < now() - make_interval(days => $1)))
      ORDER BY s.started_at`,
    [days],
  );
  return rows.map((r: { session_key: string }) => r.session_key);
}
