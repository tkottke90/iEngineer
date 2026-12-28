/**
 * Fuel / lap / pit analysis outputs. Computed server-side from the live
 * and session streams; advisory only.
 */

import type { HeldRepairView } from './held-repair.js';

export type AnalysisConfidence = 'none' | 'low' | 'medium' | 'high';

/** Why a lap is excluded from fuel or pace statistics. A list, so a reader of stored laps can drop unknown values. */
export const LAP_EXCLUSIONS = [
  'out_lap',
  'in_lap',
  'pit_road',
  'refuel',
  'caution',
  'session_change',
  'missing_data',
  'partial',
  'outlier',
] as const;

export type LapExclusion = (typeof LAP_EXCLUSIONS)[number];

export function isLapExclusion(value: unknown): value is LapExclusion {
  return (LAP_EXCLUSIONS as readonly unknown[]).includes(value);
}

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
  /** The most repair time the game showed during the stop: its time at entry, read over the stop since the session
   * frame can lag the entry. */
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

/** Where an estimated fuel level starts from (Docs/Specs/pit-plan-fuel-estimate.md). */
export interface FuelAnchor {
  /** `reading`: the last in-car fuel reading; `stop`: a pit stop's assumed fill; `start`: a full tank at lap 0. */
  kind: 'reading' | 'stop' | 'start';
  /** Our car's laps completed at the anchor. */
  lap: number;
  litres: number;
}

/** What the server assumes for a car and track when no in-car fuel data arrives. */
export interface FuelSettings {
  /** Litres per lap; null when not set. */
  fuelPerLap: number | null;
  /** Litres a stop leaves in the tank; null means a full tank. */
  stopFill: number | null;
  /** Lap time in seconds; stands in until clean laps are seen. */
  lapTime?: number | null;
}

/** `GET/PUT /api/v1/fuel-settings/current`: the current session's car and track, and their setting. */
export interface FuelSettingsDTO extends FuelSettings {
  carName: string;
  trackName: string;
}

export interface FuelAnalysis {
  /** `live`: an in-car reading now; `estimated`: worked out from an anchor, laps and fuel per lap; `none`: neither. */
  source: 'live' | 'estimated' | 'none';
  /** Where `perLapAverage` comes from: laps measured this session, or the car and track setting. */
  perLapSource: 'measured' | 'configured' | null;
  /** What an estimated level counts down from; the last reading's anchor when live. */
  anchor: FuelAnchor | null;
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
    /**
     * The repair time the game last reported, counted down, while the game is not reporting it (the driver left the car).
     * Null while it is, and when nothing is held. `service.repairLeft` stays the live reading.
     */
    heldRepair?: HeldRepairView | null;
    /** The next stop from stint length and fuel; null before a session. */
    nextStop?: NextStop | null;
  };
}

/** What a user (or the short-stop rule) says a stop did to the fuel (Docs/Specs/pit-plan-next-stop.md). */
export type StopMarkKind = 'splash' | 'none' | 'fill';

/** A stored mark for one stop of one car; `entered` is a last-stop lap typed in after joining mid-race. */
export interface StopMark {
  lap: number;
  mark: StopMarkKind | 'entered';
  /** Litres a splash added; null otherwise. */
  litres: number | null;
}

/** A value as entered for the car and track, and as measured this session. */
export interface Figure {
  yours: number | null;
  seen: number | null;
}

export interface NextStop {
  /** Laps one stint is expected to run, and where that comes from. */
  stintLaps: number | null;
  stintSource: 'seen' | 'yours' | 'measured' | null;
  /** Full stints the `seen` figure is the median of. */
  fullStints: number;
  /** The lap the running stint is counted from; null when not known. */
  fromLap: number | null;
  currentLap: number | null;
  pitLap: number | null;
  /** 0 means due now. */
  lapsToGo: number | null;
  /** `fuel`: an in-car reading from this stint decides; `stint`: the expected stint length. */
  basis: 'fuel' | 'stint' | null;
  /** Joined mid-race and no stop seen: only a typed-in last-stop lap can place the next one. */
  needsLastStop: boolean;
  /** The last stop was a splash, but with no fuel per lap its litres cannot be turned into laps. */
  splashUnknown: boolean;
  ahead: Array<{ lap: number; inS: number | null; raceTimeS: number | null }>;
  /** Stops after those in `ahead`; null when the finish is unknown. */
  moreAfter: number | null;
  noMoreStops: boolean;
  lastStop: {
    lap: number;
    durationS: number | null;
    mark: StopMarkKind;
    /** `none` decided by the short-stop rule, not by a user. */
    auto: boolean;
    litres: number | null;
  } | null;
  figures: { fuelPerLap: Figure; lapTime: Figure; stintLaps: Figure };
}
