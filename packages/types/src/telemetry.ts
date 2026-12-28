export type SessionPhase = 'PreSession' | 'Formation' | 'Racing' | 'Caution' | 'PostRace';

/**
 * Decoded `iracing:telemetry:live` entry (60 Hz). Field names are camelCase
 * versions of the SDK variables; `null` means the variable was missing or
 * unavailable in that frame. See Docs/Specs/contracts/redis-streams.md.
 */
export interface LiveFrame {
  /** Publisher wall clock, Unix ms (`_ts`). */
  ts: number;
  /** Publishing client (`_client`); null from a client that predates it. */
  clientId: string | null;
  sessionTime: number | null;
  sessionNum: number | null;
  sessionState: number | null;
  sessionFlags: number | null;
  playerCarIdx: number | null;
  lap: number | null;
  lapCompleted: number | null;
  lapDistPct: number | null;
  onPitRoad: boolean | null;
  inPitStall: boolean | null;
  pitstopActive: boolean | null;
  /** The player is in the car (also true in the pit stall). Its value after the player leaves the car is unverified. */
  isOnTrack: boolean | null;
  /** The player's own incidents, and the team's. Only the player's car reports them. */
  playerCarMyIncidentCount: number | null;
  playerCarTeamIncidentCount: number | null;
  playerCarDriverIncidentCount: number | null;
  pitSvFuel: number | null;
  speed: number | null;
  gear: number | null;
  rpm: number | null;
  throttle: number | null;
  brake: number | null;
  latAccel: number | null;
  longAccel: number | null;
  camCarIdx: number | null;
  camGroupNumber: number | null;
  camCameraNumber: number | null;
  /** Seconds of tow left: above 0 while the player's car is towed (`PlayerCarTowTime`, Client scope). */
  playerCarTowTime: number | null;
  carIdxLapDistPct: number[];
  carIdxTrackSurface: number[];
  /** The weather (Field scope): air °C, humidity 0 to 1, wind m/s and iRacing's sky code (0 to 3). */
  airTemp?: number | null;
  relativeHumidity?: number | null;
  windVel?: number | null;
  skies?: number | null;
}

/** Decoded `iracing:telemetry:session` entry (15 Hz). */
export interface SessionFrame {
  /** Rain falling now (0 to 1), the track's wetness level and race control's declaration; absent from older clients. */
  precipitation?: number | null;
  trackWetness?: number | null;
  declaredWet?: boolean | null;
  ts: number;
  /** Publishing client (`_client`); null from a client that predates it. */
  clientId: string | null;
  fuelLevel: number | null;
  fuelLevelPct: number | null;
  fuelUsePerHour: number | null;
  waterTemp: number | null;
  oilTemp: number | null;
  lapLastLapTime: number | null;
  lapBestLapTime: number | null;
  lapCurrentLapTime: number | null;
  lapDeltaToBestLap: number | null;
  /** null when unlimited (SDK reports 32767) or unavailable. */
  sessionLapsRemain: number | null;
  /** Seconds; null when unlimited or unavailable. */
  sessionTimeRemain: number | null;
  incidentCount: number | null;
  playerCarPosition: number | null;
  playerCarClassPosition: number | null;
  pitSvFlags: number | null;
  pitRepairLeft: number | null;
  pitOptRepairLeft: number | null;
  carIdxPosition: number[];
  carIdxClassPosition: number[];
  carIdxLapCompleted: number[];
  carIdxLastLapTime: number[];
  carIdxBestLapTime: number[];
  carIdxEstTime: number[];
  carIdxF2Time: number[];
  carIdxOnPitRoad: boolean[];
  carIdxTireCompound: number[];
  carIdxFastRepairsUsed: number[];
  /** `SessionFlags` bits per car; empty from a client that does not send them. */
  carIdxSessionFlags: number[];
}
