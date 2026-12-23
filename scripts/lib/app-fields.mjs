/**
 * The telemetry fields the server decodes (apps/server/src/utils/telemetry-decode.utils.ts, `toLiveFrame` and
 * `toSessionFrame`), plus the publisher's own. A fixture keeps only these, so it stays small and still
 * decodes as the real entry did. Add to it when the decoder reads a new field.
 */
export const APP_FIELDS = new Set([
  '_ts',
  '_client',
  '_client_version',
  // live stream
  'SessionTime',
  'SessionNum',
  'SessionState',
  'SessionFlags',
  'PlayerCarIdx',
  'Lap',
  'LapCompleted',
  'LapDistPct',
  'OnPitRoad',
  'PlayerCarInPitStall',
  'PitstopActive',
  'IsOnTrack',
  'PlayerCarMyIncidentCount',
  'PlayerCarTeamIncidentCount',
  'PlayerCarDriverIncidentCount',
  'PitSvFuel',
  'Speed',
  'Gear',
  'RPM',
  'Throttle',
  'Brake',
  'LatAccel',
  'LongAccel',
  'CamCarIdx',
  'CamGroupNumber',
  'CamCameraNumber',
  'PlayerCarTowTime',
  'CarIdxLapDistPct',
  'CarIdxTrackSurface',
  // session stream
  'FuelLevel',
  'FuelLevelPct',
  'FuelUsePerHour',
  'WaterTemp',
  'OilTemp',
  'LapLastLapTime',
  'LapBestLapTime',
  'LapCurrentLapTime',
  'LapDeltaToBestLap',
  'SessionLapsRemain',
  'SessionTimeRemain',
  'IncidentCount',
  'PlayerCarPosition',
  'PlayerCarClassPosition',
  'PitSvFlags',
  'PitRepairLeft',
  'PitOptRepairLeft',
  'CarIdxPosition',
  'CarIdxClassPosition',
  'CarIdxLapCompleted',
  'CarIdxLastLapTime',
  'CarIdxBestLapTime',
  'CarIdxEstTime',
  'CarIdxF2Time',
  'CarIdxOnPitRoad',
  'CarIdxTireCompound',
  'CarIdxFastRepairsUsed',
]);

/** Per-car arrays the crash cases do not use. A fixture leaves them out; the decoder reads an absent array as empty. */
const BULKY = new Set([
  'CarIdxPosition',
  'CarIdxClassPosition',
  'CarIdxLastLapTime',
  'CarIdxBestLapTime',
  'CarIdxEstTime',
  'CarIdxF2Time',
  'CarIdxTireCompound',
  'CarIdxFastRepairsUsed',
]);

/** What a committed fixture keeps: the fields the server decodes, less the bulky arrays above. */
export const FIXTURE_FIELDS = new Set([...APP_FIELDS].filter((f) => !BULKY.has(f)));
