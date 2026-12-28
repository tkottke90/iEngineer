import type { Pool } from 'pg';

/** Of the given sessions, those whose samples are rolled up: their samples are read from the stats tables. */
export async function rolledUpSessions(pool: Pool, keys: readonly string[]): Promise<Set<string>> {
  const { rows } = await pool.query(
    'SELECT session_key FROM sessions WHERE session_key = ANY($1::text[]) AND samples_rolled_up_at IS NOT NULL',
    [[...keys]],
  );
  return new Set(rows.map((r) => r.session_key as string));
}

export interface SessionLabelRow {
  sessionKey: string;
  trackName: string | null;
  sessionType?: string | null;
  startedAt: Date;
}

/** Each session's track, type and start, to name it in a result. */
export async function sessionLabelRows(
  pool: Pool,
  keys: readonly string[],
): Promise<SessionLabelRow[]> {
  const { rows } = await pool.query(
    'SELECT session_key, track_name, session_type, started_at FROM sessions WHERE session_key = ANY($1::text[])',
    [[...keys]],
  );
  return rows.map((r) => ({
    sessionKey: r.session_key,
    trackName: r.track_name,
    sessionType: r.session_type,
    startedAt: r.started_at,
  }));
}
