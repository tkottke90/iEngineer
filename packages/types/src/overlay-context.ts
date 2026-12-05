/**
 * Data injected into stream-overlay templates (Docs/Specs/overlays.md §5).
 * Field meanings are documented once, in `overlay-fields.ts`; this file is the
 * matching TypeScript shape. Missing values are `null`, never `0` or `""`.
 */
export const OVERLAY_SCHEMA_VERSION = 1;

/** One car/driver, as shown on a broadcast. */
export interface DriverView {
  carIdx: number;
  name: string;
  abbrevName: string | null;
  carNumber: string;
  carName: string;
  className: string | null;
  teamName: string | null;
  iRating: number | null;
  license: string | null;
  safetyRating: number | null;
  position: number | null;
  classPosition: number | null;
  lapsCompleted: number | null;
  lastLapTime: number | null;
  bestLapTime: number | null;
  gapToLeader: number | null;
  interval: number | null;
  onPitRoad: boolean;
  pitStops: number;
  isPlayer: boolean;
  isOnCamera: boolean;
}

export interface BattleView {
  ahead: DriverView;
  behind: DriverView;
  /** Seconds between the two cars. */
  gap: number | null;
}

export interface OverlayContext {
  meta: {
    schemaVersion: number;
    dataVersion: number;
    generatedAt: number;
    sessionActive: boolean;
    stale: boolean;
    ageMs: number | null;
  };
  session: {
    trackName: string | null;
    trackConfig: string | null;
    sessionType: string | null;
    lapsRemaining: number | null;
    timeRemaining: number | null;
    fieldSize: number;
  };
  player: DriverView | null;
  camera: {
    driver: DriverView | null;
    groupName: string | null;
  };
  standings: DriverView[];
  battles: BattleView[];
  telemetry: {
    speedKph: number | null;
    speedMph: number | null;
    gear: number | null;
    rpm: number | null;
    throttlePct: number | null;
    brakePct: number | null;
  } | null;
  laps: {
    last: number | null;
    best: number | null;
    average: number | null;
    trendPerLap: number | null;
  } | null;
  fuel: {
    level: number | null;
    pct: number | null;
    perLap: number | null;
    lapsOfFuel: number | null;
  } | null;
}
