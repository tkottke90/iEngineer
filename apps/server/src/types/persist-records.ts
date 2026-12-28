import type { CarLapRecord, CarPitStopRecord } from '@iracing-engineer/types';

export interface SessionStartRecord {
  kind: 'session_start';
  sessionKey: string;
  startedAt: number;
  subSessionId: number | null;
  sessionId: number | null;
  sessionNum: number | null;
  trackName: string | null;
  carName: string | null;
  sessionType: string | null;
}

export interface SessionEndRecord {
  kind: 'session_end';
  sessionKey: string;
  endedAt: number;
}

/**
 * When a Race session is due to end (Docs/Specs/schedule-forecast.md §2): its first frame's time plus the time
 * remaining. Written once per session.
 */
export interface SessionPlannedEndRecord {
  kind: 'session_planned_end';
  sessionKey: string;
  plannedEndAt: number;
}

export interface TelemetrySample {
  sessionKey: string;
  /** The analysed car sampled (-1 on rows from before samples were per car). */
  carIdx: number;
  /** The driver in the car; null while unknown. */
  driverId: string | null;
  ts: number;
  sessionTime: number | null;
  lap: number | null;
  lapDistPct: number | null;
  speed: number | null;
  gear: number | null;
  rpm: number | null;
  throttle: number | null;
  brake: number | null;
  fuelLevel: number | null;
  onPitRoad: boolean | null;
}

/** One occupant of a car. `endedAt` is null while they are still in it. */
export interface OccupancyRecord {
  kind: 'occupancy';
  sessionKey: string;
  carIdx: number;
  driverId: string | null;
  driverName: string | null;
  startedAt: number;
  endedAt: number | null;
  midStint: boolean;
}

export type StintCloseReason = 'pit_entry' | 'session_end' | 'closed_on_recovery';

/** Written when a stint opens (`endedAt` null) and again when it closes. */
export interface StintRecord {
  kind: 'stint';
  sessionKey: string;
  carIdx: number;
  stintNo: number;
  driverId: string | null;
  startedAt: number;
  endedAt: number | null;
  startLap: number | null;
  endLap: number | null;
  laps: number | null;
  closedReason: StintCloseReason | null;
}

export interface IncidentRecord {
  kind: 'incident';
  sessionKey: string;
  carIdx: number;
  driverId: string | null;
  ts: number;
  lap: number | null;
  delta: number;
  source: 'driver' | 'team';
}

/** A race event, kept for the session's history (`race_events`). */
export interface RaceEventRecord {
  kind: 'race_event';
  sessionKey: string;
  /** When the event was detected, Unix ms. */
  ts: number;
  type: string;
  sessionTime: number | null;
  lap: number | null;
  lapDistPct: number | null;
  /** The car the event is about, from `payload.carIdx`; null for session-wide events. */
  carIdx: number | null;
  payload: Record<string, unknown>;
}

/** One car at one instant, from the CarIdx* arrays every car provides. */
export interface CarSample {
  sessionKey: string;
  carIdx: number;
  driverId: string | null;
  ts: number;
  lap: number | null;
  lapDistPct: number | null;
  position: number | null;
  classPosition: number | null;
  gapToLeader: number | null;
  onPitRoad: boolean | null;
  trackSurface: number | null;
}

/** A car's class and identity, from the session YAML. One row per car per session. */
export interface SessionCarRecord {
  kind: 'session_car';
  sessionKey: string;
  carIdx: number;
  carClassId: number | null;
  carClassName: string | null;
  carNumber: string | null;
  teamName: string | null;
}

/** A car's starting class position: written once onto its `session_cars` row (Docs/Specs/spotter-insights-views.md). */
export interface CarStartRecord {
  kind: 'car_start';
  sessionKey: string;
  carIdx: number;
  classPosition: number;
  lap: number;
}

/** A user bound to a session (Docs/Specs/session-bindings.md §2): written once, never updated. */
export interface UserSessionRecord {
  kind: 'user_session';
  sessionKey: string;
  userId: number;
  source: 'client' | 'iracing_id' | 'schedule';
  carIdx: number | null;
}

export type PersistRecord =
  | SessionStartRecord
  | SessionEndRecord
  | SessionPlannedEndRecord
  | { kind: 'lap'; record: CarLapRecord }
  | { kind: 'pit_stop'; record: CarPitStopRecord }
  | OccupancyRecord
  | StintRecord
  | IncidentRecord
  | SessionCarRecord
  | CarStartRecord
  | RaceEventRecord
  | UserSessionRecord
  | { kind: 'sample'; sample: TelemetrySample }
  | { kind: 'car_sample'; sample: CarSample };

/**
 * Records that mark session structure — never dropped before samples. Both
 * kinds of sample are droppable history; everything else is not.
 */
export function isBoundary(r: PersistRecord): boolean {
  return r.kind !== 'sample' && r.kind !== 'car_sample';
}
