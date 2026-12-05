import type { Pool } from 'pg';
import type {
  PersistRecord,
  SessionEndRecord,
  SessionStartRecord,
  TelemetrySample,
} from './records.js';
import type { LapRecord, PitStopRecord } from '@iracing-engineer/types';

/**
 * Writes a mixed batch in one transaction, grouped by table in an order that
 * keeps session rows ahead of the rows that reference them.
 */
export function createPgWriter(pool: Pool) {
  return async function writeBatch(batch: PersistRecord[]): Promise<void> {
    const starts: SessionStartRecord[] = [];
    const ends: SessionEndRecord[] = [];
    const laps: LapRecord[] = [];
    const stops: PitStopRecord[] = [];
    const samples: TelemetrySample[] = [];
    for (const r of batch) {
      if (r.kind === 'session_start') starts.push(r);
      else if (r.kind === 'session_end') ends.push(r);
      else if (r.kind === 'lap') laps.push(r.record);
      else if (r.kind === 'pit_stop') stops.push(r.record);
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
             track_name = EXCLUDED.track_name, car_name = EXCLUDED.car_name,
             session_type = EXCLUDED.session_type, ended_at = NULL`,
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
          laps.map((l) => [
            l.sessionKey,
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
          `ON CONFLICT (session_key, lap) DO UPDATE SET
             lap_time = EXCLUDED.lap_time, fuel_start = EXCLUDED.fuel_start, fuel_end = EXCLUDED.fuel_end,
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
          stops.map((p) => [
            p.sessionKey,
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
          'ON CONFLICT (session_key, entered_at) DO NOTHING',
        );
        await client.query(text, values);
      }
      if (samples.length) {
        const { text, values } = multiInsert(
          'telemetry_samples',
          [
            'session_key',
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
          'ON CONFLICT (session_key, ts) DO NOTHING',
        );
        await client.query(text, values);
      }
      for (const e of ends) {
        await client.query(
          'UPDATE sessions SET ended_at = to_timestamp($2 / 1000.0) WHERE session_key = $1',
          [e.sessionKey, e.endedAt],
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

/** Delete samples older than `days`. Returns rows deleted. */
export async function applyRetention(pool: Pool, days: number): Promise<number> {
  const res = await pool.query(
    `DELETE FROM telemetry_samples WHERE ts < now() - make_interval(days => $1)`,
    [days],
  );
  return res.rowCount ?? 0;
}
