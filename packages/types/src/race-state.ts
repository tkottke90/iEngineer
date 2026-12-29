import type { BattleStatus } from './models.js';

export const SessionFlags = {
  checkered: 0x0001,
  white: 0x0002,
  green: 0x0004,
  yellow: 0x0008,
  red: 0x0010,
  blue: 0x0020,
  debris: 0x0040,
  crossed: 0x0080,
  yellowWaving: 0x0100,
  oneLapToGreen: 0x0200,
  greenHeld: 0x0400,
  tenToGo: 0x0800,
  fiveToGo: 0x1000,
  randomWaving: 0x2000,
  caution: 0x4000,
  cautionWaving: 0x8000,
  // Driver flags, per irsdk_defines.h.
  black: 0x10000,
  disqualify: 0x20000,
  servicible: 0x40000,
  furled: 0x80000,
  repair: 0x100000,
  startHidden: 0x10000000,
  startReady: 0x20000000,
  startSet: 0x40000000,
  startGo: 0x80000000,
} as const;

export type SessionFlagKey = keyof typeof SessionFlags;

export interface WeatherState {
  tempCelsius: number;
  humidity: number;
  windSpeedMs: number;
  skies: string;
}

export interface SessionState {
  sessionId: string;
  trackName: string;
  trackLengthMeters: number;
  sessionType: string;
  sessionPhase: import('./telemetry.js').SessionPhase;
  lapsTotal: number | null;
  lapsRemaining: number | null;
  timeRemaining: number | null;
  flags: number;
  /** Null until the field client's telemetry reports it. */
  weather: WeatherState | null;
  sessionStartWallClock: number;
  /** The player's CarIdx (hero), null when spectating / no session. */
  playerCarIdx: number | null;
}

/**
 * What a car is doing, worked out by the server each session frame (`Docs/Specs/race-control-spotter-view.md`).
 * `off_track`, `stopped`, `slow` and `towing` are trouble; `pit` and `out` are normal.
 */
export type CarStatus = 'racing' | 'pit' | 'off_track' | 'stopped' | 'slow' | 'towing' | 'out';

export interface CarState {
  carIdx: number;
  driverName: string;
  carNumber: string;
  teamName: string;
  carClassId: number;
  lapDistPct: number;
  trackSurface: number;
  position: number;
  classPosition: number;
  lapCompleted: number;
  lastLapTime: number;
  bestLapTime: number;
  estimatedLapTime: number;
  gapToLeader: number;
  onPitRoad: boolean;
  /** The compound name from the session's DriverTires, or null when unknown. */
  tireCompound: string | null;
  fastRepairsUsed: number;
  pitEntryTime: number | null;
  pitExitTime: number | null;
  lastPitLap: number | null;
  lapsSinceLastPit: number | null;
  estimatedPitDuration: number | null;
  /** Pit-road entries this session. */
  pitStops: number;
  /** Who is in the car (iRacing customer id, else `name:<name>`); null while unknown. */
  driverId: string | null;
  /** The current stint (1-based) and when it began (Unix ms); null before the car is tracked. */
  stintNo: number | null;
  stintStartedAt: number | null;
  status: CarStatus;
  /** Average of the car's last clean laps (no pit road, no caution), in seconds; null before the first. */
  paceAvg: number | null;
  /** How many laps `paceAvg` covers, 0–5. */
  paceLaps: number;
  /** Distinct drivers seen in the car this session; null before the first. */
  driversSeen: number | null;
  /** Class position when the car completed the first race lap the server saw, and that lap; null until then. */
  startPosition: { classPosition: number; lap: number } | null;
}

export interface HeroState extends CarState {
  fuelLevel: number | null;
  fuelUsePerHour: number | null;
  brake: number | null;
  throttle: number | null;
  latAccel: number | null;
  longAccel: number | null;
  speed: number | null;
  gear: number | null;
  waterTemp: number | null;
  oilTemp: number | null;
  incidentCount: number | null;
  lapDeltaToBest: number | null;
  lapCurrentTime: number | null;
}

export interface ActiveBattle {
  leadCarIdx: number;
  trailCarIdx: number;
}

/** One pair of adjacent cars in a class, as the gap model sees it (`Docs/Specs/gap-model-battles.md`). */
export interface GapPair {
  leadCarIdx: number;
  trailCarIdx: number;
  gapSeconds: number;
  /** Seconds per lap, positive while the gap shrinks; null until the rate window and a lap time are known. */
  closingRate: number | null;
  lapsToContact: number | null;
  battleStatus: BattleStatus;
}

export interface DerivedSignals {
  activeBattles: ActiveBattle[];
  /** Every pair of adjacent cars within a class. */
  gaps: GapPair[];
  pitWindowOpen: boolean;
}

export interface RaceState {
  session: SessionState;
  field: Record<number, CarState>;
  hero: HeroState | null;
  signals: DerivedSignals;
}
