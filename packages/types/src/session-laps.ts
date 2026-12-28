import type { LapExclusion } from './analysis.js';

/**
 * One car's laps for a whole session, grouped by its stints: `GET /api/v1/sessions/:key/laps?carIdx=N`
 * (Docs/Specs/race-control-lap-history.md §1). Null is unknown, never 0.
 */
export interface SessionLapStint {
  stintNo: number;
  driverId: string | null;
  /** The driver's latest name in the session's occupancy; null when unknown. */
  driverName: string | null;
  startLap: number | null;
  /** null while the stint is open. */
  endLap: number | null;
}

export interface SessionLap {
  lap: number;
  /** Seconds. */
  lapTime: number | null;
  /** Litres. */
  fuelUsed: number | null;
  validForPace: boolean;
  validForFuel: boolean;
  exclusions: LapExclusion[];
  driverId: string | null;
}

export interface SessionLaps {
  sessionKey: string;
  carIdx: number;
  /** Oldest first. */
  stints: SessionLapStint[];
  /** Oldest first: the newest `MAX_SESSION_LAPS` at most. */
  laps: SessionLap[];
}

/** The most laps one response carries: a 24-hour race is about 900. */
export const MAX_SESSION_LAPS = 2000;

/** An earlier session of the same event, with our car's laps in it. */
export interface EarlierSessionLaps extends SessionLaps {
  sessionNum: number;
  /** As stored; null when unknown. */
  sessionType: string | null;
}

/** `GET /api/v1/sessions/:key/laps/earlier?carIdx=N` (Docs/Specs/race-control-earlier-laps.md). */
export interface SessionEarlierLaps {
  /** Newest first; only sessions with laps. */
  sessions: EarlierSessionLaps[];
  /** The car's number in `:key` is not stored yet, so nothing could be matched: ask again. */
  pending: boolean;
}
