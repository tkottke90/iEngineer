export type EventType =
  | 'session:phase_change'
  | 'session:flag_yellow'
  | 'session:flag_green'
  | 'session:flag_checkered'
  | 'session:safety_car_deployed'
  | 'session:safety_car_cleared'
  | 'hero:pit_entry'
  | 'hero:pit_exit'
  | 'hero:position_change'
  | 'hero:incident'
  | 'hero:blue_flag'
  | 'hero:blue_flag_cleared'
  | 'hero:fuel_critical'
  | 'hero:pit_limiter_active'
  | 'hero:pit_window_open'
  | 'hero:pace_degradation'
  | 'hero:lap_complete'
  /** A car's status entered or left trouble (`CarStatus`): payload `{ carIdx, from, to }`. */
  | 'hero:status_change'
  /** The game's tow time (`PlayerCarTowTime`) rose above 0 or returned: `{ carIdx, towS, phase: 'start' | 'end' }`. */
  | 'hero:tow'
  /** A spotter cleared the repair time held for the car: `{ userId, name, clearedS, optClearedS, seenAt }` (the estimate when cleared, and when the game last reported it). */
  | 'hero:repair_cleared'
  | 'competitor:pit_entry'
  | 'competitor:pit_exit'
  | 'competitor:position_change'
  | 'competitor:status_change'
  | 'gap:closing'
  | 'gap:battle'
  | 'gap:resolved'
  | 'gap:pulling_away'
  | 'source:upgraded';

export interface RaceEvent {
  type: EventType;
  sessionId: string;
  /**
   * The car the event is about: a `hero:*` event's analysed car, a competitor's car; null for session-wide events.
   * Absent on events from before per-car analysis (Docs/Specs/per-car-analysis.md §2).
   */
  carIdx?: number | null;
  sessionTime: number | null;
  lapNumber: number | null;
  lapDistPct: number | null;
  payload: Record<string, unknown>;
}
