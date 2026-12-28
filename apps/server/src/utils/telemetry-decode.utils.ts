import type { LiveFrame, SessionFrame } from '@iracing-engineer/types';

/**
 * The one place SDK variable names (the wire format, see
 * Docs/Specs/contracts/redis-streams.md) are mapped to the hub's typed frames.
 * Input is the object `parseEntries` reconstructs from a field-per-column
 * stream entry: SDK names → coerced values, unavailable values as null.
 */
export type RawFrame = Record<string, unknown>;

/** iRacing reports "unlimited" laps/time with sentinels. */
const UNLIMITED_LAPS = 32767;
const UNLIMITED_TIME_S = 604800; // one week

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function bool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === 0) return v === 1;
  return null;
}

function numArray(v: unknown): number[] {
  return Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? x : Number(x))) : [];
}

function boolArray(v: unknown): boolean[] {
  return Array.isArray(v) ? v.map((x) => x === true || x === 1) : [];
}

// `parseEntries` turns numeric-looking strings into numbers, so an id can arrive as either.
function clientId(v: unknown): string | null {
  if (typeof v === 'string') return v === '' ? null : v;
  return typeof v === 'number' ? String(v) : null;
}

export function parseRawFrame(payload: string): RawFrame | null {
  try {
    const parsed: unknown = JSON.parse(payload);
    return typeof parsed === 'object' && parsed !== null ? (parsed as RawFrame) : null;
  } catch {
    return null;
  }
}

export function toLiveFrame(raw: RawFrame, receivedAt = Date.now()): LiveFrame {
  return {
    ts: num(raw._ts) ?? receivedAt,
    clientId: clientId(raw._client),
    sessionTime: num(raw.SessionTime),
    sessionNum: num(raw.SessionNum),
    sessionState: num(raw.SessionState),
    sessionFlags: num(raw.SessionFlags),
    playerCarIdx: num(raw.PlayerCarIdx),
    lap: num(raw.Lap),
    lapCompleted: num(raw.LapCompleted),
    lapDistPct: num(raw.LapDistPct),
    onPitRoad: bool(raw.OnPitRoad),
    inPitStall: bool(raw.PlayerCarInPitStall),
    pitstopActive: bool(raw.PitstopActive),
    isOnTrack: bool(raw.IsOnTrack),
    playerCarMyIncidentCount: num(raw.PlayerCarMyIncidentCount),
    playerCarTeamIncidentCount: num(raw.PlayerCarTeamIncidentCount),
    playerCarDriverIncidentCount: num(raw.PlayerCarDriverIncidentCount),
    pitSvFuel: num(raw.PitSvFuel),
    speed: num(raw.Speed),
    gear: num(raw.Gear),
    rpm: num(raw.RPM),
    throttle: num(raw.Throttle),
    brake: num(raw.Brake),
    latAccel: num(raw.LatAccel),
    longAccel: num(raw.LongAccel),
    camCarIdx: num(raw.CamCarIdx),
    camGroupNumber: num(raw.CamGroupNumber),
    camCameraNumber: num(raw.CamCameraNumber),
    playerCarTowTime: num(raw.PlayerCarTowTime),
    carIdxLapDistPct: numArray(raw.CarIdxLapDistPct),
    carIdxTrackSurface: numArray(raw.CarIdxTrackSurface),
    airTemp: num(raw.AirTemp),
    relativeHumidity: num(raw.RelativeHumidity),
    windVel: num(raw.WindVel),
    skies: num(raw.Skies),
  };
}

export function toSessionFrame(raw: RawFrame, receivedAt = Date.now()): SessionFrame {
  const lapsRemain = num(raw.SessionLapsRemain);
  const timeRemain = num(raw.SessionTimeRemain);
  return {
    ts: num(raw._ts) ?? receivedAt,
    clientId: clientId(raw._client),
    fuelLevel: num(raw.FuelLevel),
    fuelLevelPct: num(raw.FuelLevelPct),
    fuelUsePerHour: num(raw.FuelUsePerHour),
    waterTemp: num(raw.WaterTemp),
    oilTemp: num(raw.OilTemp),
    lapLastLapTime: num(raw.LapLastLapTime),
    lapBestLapTime: num(raw.LapBestLapTime),
    lapCurrentLapTime: num(raw.LapCurrentLapTime),
    lapDeltaToBestLap: num(raw.LapDeltaToBestLap),
    sessionLapsRemain:
      lapsRemain === null || lapsRemain < 0 || lapsRemain >= UNLIMITED_LAPS ? null : lapsRemain,
    sessionTimeRemain:
      timeRemain === null || timeRemain < 0 || timeRemain >= UNLIMITED_TIME_S ? null : timeRemain,
    incidentCount: num(raw.IncidentCount),
    playerCarPosition: num(raw.PlayerCarPosition),
    playerCarClassPosition: num(raw.PlayerCarClassPosition),
    pitSvFlags: num(raw.PitSvFlags),
    pitRepairLeft: num(raw.PitRepairLeft),
    pitOptRepairLeft: num(raw.PitOptRepairLeft),
    carIdxPosition: numArray(raw.CarIdxPosition),
    carIdxClassPosition: numArray(raw.CarIdxClassPosition),
    carIdxLapCompleted: numArray(raw.CarIdxLapCompleted),
    carIdxLastLapTime: numArray(raw.CarIdxLastLapTime),
    carIdxBestLapTime: numArray(raw.CarIdxBestLapTime),
    carIdxEstTime: numArray(raw.CarIdxEstTime),
    carIdxF2Time: numArray(raw.CarIdxF2Time),
    carIdxOnPitRoad: boolArray(raw.CarIdxOnPitRoad),
    carIdxTireCompound: numArray(raw.CarIdxTireCompound),
    carIdxFastRepairsUsed: numArray(raw.CarIdxFastRepairsUsed),
    carIdxSessionFlags: numArray(raw.CarIdxSessionFlags),
    precipitation: num(raw.Precipitation),
    trackWetness: num(raw.TrackWetness),
    declaredWet: raw.WeatherDeclaredWet === undefined ? null : bool(raw.WeatherDeclaredWet),
  };
}

/** PitSvFlags bits (irsdk_PitSvFlags). */
export const PitSvFlag = {
  lfTireChange: 0x01,
  rfTireChange: 0x02,
  lrTireChange: 0x04,
  rrTireChange: 0x08,
  fuelFill: 0x10,
  windshieldTearoff: 0x20,
  fastRepair: 0x40,
} as const;
