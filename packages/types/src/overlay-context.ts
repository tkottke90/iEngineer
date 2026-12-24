/**
 * Data injected into stream-overlay templates (Docs/Specs/overlays.md §5).
 * Field meanings are documented once, in `overlay-fields.ts`; this file is the
 * matching TypeScript shape. Missing values are `null`, never `0` or `""`.
 */
export const OVERLAY_SCHEMA_VERSION = 2;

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

/**
 * `ok`: a value. `no_data`: nothing matched, or the alias has nobody (never 0).
 * `pending`: the alias just moved to a car that has not been evaluated yet.
 * `stale`: the last refresh failed; the previous value is still shown.
 */
export type OverlayMetricStatus = 'ok' | 'no_data' | 'pending' | 'stale';

/** A metric of shape `value` for one alias. */
export interface OverlayMetricValue {
  value: number | null;
  samples: number;
  /** The open stint contributed, so the value can still change. */
  partial: boolean;
  status: OverlayMetricStatus;
}

/** A metric of shape `series` for one alias: oldest point first, sparse. */
export interface OverlayMetricSeries {
  /** `x` is the lap number, or the car's stint number. */
  points: { x: number; y: number; driverId?: string }[];
  /** The newest point comes from the open stint or lap. */
  partial: boolean;
  status: OverlayMetricStatus;
}

export type OverlayMetricEntry = OverlayMetricValue | OverlayMetricSeries;

/** One driver of the player's car, for the `teammates` alias. */
export type OverlayMetricTeammate = OverlayMetricEntry & { driver: { id: string; name: string } };

/**
 * `metrics.<slug>.<alias>`. Aliases: car (`player`, `camera`, `ahead`, `behind`,
 * `leader`, `classLeader`, `classAhead`,
 * `classBehind`), driver (`current`, `cameraDriver`), the whole session
 * (`session`) and the list `teammates`. The built-ins and the overlay owner's
 * metrics appear (Docs/Specs/metric-builder.md §5).
 */
export type OverlayMetrics = Record<
  string,
  Record<string, OverlayMetricEntry | OverlayMetricTeammate[]>
>;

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
  metrics: OverlayMetrics;
}
