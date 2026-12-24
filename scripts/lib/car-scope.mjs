/**
 * What the client stops sending while its driver is out of the car (Car scope, apps/tauri-client
 * publisher_task.rs): the simulator's lean stream, for a team-race replay (Docs/Specs/pit-plan-fuel-estimate.md)
 * and for a driver who leaves the car in an accident. The Client-scope fields stay: `IsOnTrack`,
 * `PlayerCarTowTime` and the two incident counts. scripts/accident-scenario.test.mjs checks both lists
 * against a recording.
 */
export const PLAYER_LIVE = [
  'Lap',
  'LapCompleted',
  'LapDistPct',
  'OnPitRoad',
  'PlayerCarInPitStall',
  'PlayerCarDriverIncidentCount',
  'PitstopActive',
  'PitSvFuel',
  'Speed',
  'Gear',
  'RPM',
  'Throttle',
  'Brake',
  'LatAccel',
  'LongAccel',
];
export const PLAYER_SESSION = [
  'FuelLevel',
  'FuelLevelPct',
  'FuelUsePerHour',
  'WaterTemp',
  'OilTemp',
  'LapLastLapTime',
  'LapBestLapTime',
  'LapCurrentLapTime',
  'LapDeltaToBestLap',
  'PitSvFlags',
  'PitRepairLeft',
  'PitOptRepairLeft',
];
