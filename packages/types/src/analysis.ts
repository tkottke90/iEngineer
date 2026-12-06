/**
 * Hub fuel / lap / pit analysis outputs. Computed server-side from the live
 * and session streams; advisory only.
 */

export type AnalysisConfidence = 'none' | 'low' | 'medium' | 'high';

/** Why a lap is excluded from fuel or pace statistics. */
export type LapExclusion =
  | 'out_lap'
  | 'in_lap'
  | 'pit_road'
  | 'refuel'
  | 'caution'
  | 'session_change'
  | 'missing_data'
  | 'partial'
  | 'outlier';

export interface LapRecord {
  sessionKey: string;
  /** Lap number that was completed (iRacing LapCompleted after the boundary). */
  lap: number;
  /** Seconds, measured between boundary SessionTimes (60 Hz). */
  lapTime: number | null;
  fuelStart: number | null;
  fuelEnd: number | null;
  /** fuelStart − fuelEnd; null if either is missing or the lap was refuelled. */
  fuelUsed: number | null;
  /** True when the lap counts towards fuel statistics. */
  validForFuel: boolean;
  /** True when the lap counts towards pace statistics. */
  validForPace: boolean;
  exclusions: LapExclusion[];
  /** Unix ms of the lap boundary (publisher clock). */
  completedAt: number;
}

export interface PitStopRecord {
  sessionKey: string;
  /** LapCompleted when the car entered pit road. */
  lap: number;
  enteredAt: number;
  exitedAt: number;
  /** Seconds on pit road. */
  durationS: number;
  fuelBefore: number | null;
  fuelAfter: number | null;
  fuelAdded: number | null;
  /** True if the car stopped in its stall / service was active. */
  serviced: boolean;
  repairLeftAtEntry: number | null;
  optRepairLeftAtEntry: number | null;
}

/**
 * A lap as persisted: the hero's own `LapRecord` or one derived for any car,
 * attributed to the car and the driver in it (`null` = unknown driver).
 * `carIdx` is -1 on rows written before multi-driver tracking.
 */
export type CarLapRecord = LapRecord & { carIdx: number; driverId: string | null };

/** A pit stop as persisted. Rich fields are null for cars other than the player's. */
export type CarPitStopRecord = Omit<PitStopRecord, 'serviced'> & {
  carIdx: number;
  driverId: string | null;
  serviced: boolean | null;
};

export interface LapStats {
  last: number | null;
  best: number | null;
  /** Mean of pace-valid laps in the window. */
  average: number | null;
  /** Seconds per lap over the last 5 pace-valid laps (negative = getting faster). */
  trendPerLap: number | null;
  validCount: number;
}

export interface FuelAnalysis {
  level: number | null;
  /** Usable tank capacity in litres (FuelMaxLtr × MaxFuelPct), if known. */
  tankCapacity: number | null;
  perLapLast: number | null;
  /** Rolling mean over the last 5 fuel-valid laps. */
  perLapAverage: number | null;
  /** Laps the current fuel lasts at the rolling average. */
  lapsOfFuel: number | null;
  /** Laps left in the session (laps race), or estimated from time and pace. */
  raceLapsRemaining: number | null;
  raceLapsEstimated: boolean;
  confidence: AnalysisConfidence;
  validLaps: number;
}

export interface ServiceState {
  /** Fuel requested in the pit menu (litres). */
  pitSvFuel: number | null;
  tiresRequested: { lf: boolean; rf: boolean; lr: boolean; rr: boolean } | null;
  fuelFill: boolean | null;
  fastRepair: boolean | null;
  windshieldTearoff: boolean | null;
  repairLeft: number | null;
  optRepairLeft: number | null;
}

export interface PitRecommendation {
  /** Fuel needed to finish including the safety margin, litres. */
  fuelNeeded: number | null;
  /** Fuel to add at the next stop (≥ 0, capped by tank capacity), litres. */
  suggestedAdd: number | null;
  canFinishWithoutStop: boolean | null;
  /** Laps of fuel left over at the finish without stopping (negative = short). */
  marginLaps: number | null;
  /** True when even a full tank cannot reach the finish. */
  needsAdditionalStops: boolean;
  safetyMarginLaps: number;
  assumptions: string[];
  /** Inputs that are missing, making the recommendation incomplete. */
  missing: string[];
}

export interface StrategySnapshot {
  sessionKey: string | null;
  computedAt: number;
  /** ms since the last live / session frame, null if none yet. */
  liveAgeMs: number | null;
  sessionAgeMs: number | null;
  onPitRoad: boolean | null;
  currentLap: number | null;
  laps: LapRecord[];
  lapStats: LapStats;
  fuel: FuelAnalysis;
  pit: {
    recommendation: PitRecommendation;
    service: ServiceState;
    lastStop: PitStopRecord | null;
  };
}
