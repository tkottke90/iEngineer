/**
 * Session explorer feed (Docs/Specs/session-explorer.md), served by apps/hub-server only: apps/server draws these
 * charts through the Data Explorer (Docs/Specs/live-session-charts.md), and its sample rollup still folds samples into
 * `ExplorerPoint`s. Hand-written: nothing here crosses Redis. Every measured value is nullable, and null is a gap in
 * the chart, never zero.
 */

export type ExplorerAxis = 'session' | 'stint';

export type ExplorerPointKey =
  | 'lap_time'
  | 'fuel_used'
  | 'position'
  | 'class_position'
  | 'gap_to_leader'
  | 'gap_ahead'
  | 'gap_behind';

export interface ExplorerCar {
  carIdx: number;
  carNumber: string | null;
  teamName: string | null;
  carClassId: number | null;
  carClassName: string | null;
}

export interface ExplorerDriver {
  driverId: string;
  driverName: string | null;
  carIdxs: number[];
}

export interface ExplorerStint {
  carIdx: number;
  stintNo: number;
  driverId: string | null;
  startedAt: string;
  endedAt: string | null;
  /** Laps the car had completed when the stint opened. */
  startLap: number | null;
  endLap: number | null;
}

export interface ExplorerOccupancy {
  carIdx: number;
  driverId: string | null;
  driverName: string | null;
  startedAt: string;
  endedAt: string | null;
  midStint: boolean;
}

export interface ExplorerPitStop {
  carIdx: number;
  driverId: string | null;
  lap: number;
  enteredAt: string;
  durationS: number;
  fuelAdded: number | null;
  repairLeftAtEntry: number | null;
}

export type ExplorerLapFlag = 'in_lap' | 'out_lap' | 'invalid';

export interface ExplorerLap {
  carIdx: number;
  lap: number;
  stintNo: number | null;
  /** 1 for the first lap completed in the stint. */
  lapInStint: number | null;
  driverId: string | null;
  lapTime: number | null;
  fuelUsed: number | null;
  flags: ExplorerLapFlag[];
}

/** One point of a car's series on the fractional-lap axis. */
export interface ExplorerPoint {
  /** Laps completed plus the fraction of the current lap. */
  x: number;
  position: number | null;
  classPosition: number | null;
  gapToLeader: number | null;
  /** Seconds to the car one overall position ahead or behind at the same tick. */
  gapAhead: number | null;
  gapBehind: number | null;
  /** The car one overall position ahead or behind when the interval was taken. */
  aheadCarIdx: number | null;
  behindCarIdx: number | null;
  /** The same, in class order (class position, same class). */
  classGapAhead: number | null;
  classGapBehind: number | null;
  classAheadCarIdx: number | null;
  classBehindCarIdx: number | null;
}

export interface ExplorerCarSeries {
  carIdx: number;
  points: ExplorerPoint[];
}

export interface ExplorerSnapshot {
  sessionKey: string;
  live: boolean;
  /** The last rebuild failed; the data is the previous good one. */
  stale: boolean;
  builtAt: string;
  cars: ExplorerCar[];
  drivers: ExplorerDriver[];
  stints: ExplorerStint[];
  occupancy: ExplorerOccupancy[];
  pitStops: ExplorerPitStop[];
  laps: ExplorerLap[];
  series: ExplorerCarSeries[];
}

/** One plotted point. `y` null is a gap in the line, never zero. */
export interface ExplorerLinePoint {
  x: number;
  y: number | null;
  /** Laps only: the lap number, and why it may not be a clean pace lap. */
  lap?: number;
  flags?: ExplorerLapFlag[];
  /** Gap series only: the car one position ahead or behind (per the gap point). */
  otherCarIdx?: number | null;
}

export interface ExplorerLine {
  id: string;
  carIdx: number;
  driverId: string | null;
  /** Set on the stint axis, where there is one line per stint. */
  stintNo: number | null;
  points: ExplorerLinePoint[];
}

/** A configured metric evaluated for one target, drawn as a reference line. */
export interface ExplorerMetricLine {
  carIdx: number | null;
  driverId: string | null;
  value: number | null;
  samples: number;
  /** The open stint contributed, so the value can still change. */
  partial: boolean;
}

export interface ExplorerMetricOption {
  id: number;
  name: string;
}

export interface ExplorerSessionOption {
  sessionKey: string;
  trackName: string | null;
  sessionType: string | null;
  startedAt: string;
  endedAt: string | null;
}

/** What the page receives: the selection's slice of the cached snapshot. */
export interface ExplorerSlice {
  state: 'ok' | 'empty' | 'unavailable';
  sessionKey: string | null;
  live: boolean;
  stale: boolean;
  builtAt: string | null;
  axis: ExplorerAxis;
  point: ExplorerPointKey;
  /** Order for the gap-ahead and gap-behind points. */
  scope: 'overall' | 'class';
  /** The sessions the picker offers, newest first, and the one being received now. */
  sessions: ExplorerSessionOption[];
  liveSessionKey: string | null;
  /** Every car and driver of the session, for the pickers. */
  cars: ExplorerCar[];
  drivers: ExplorerDriver[];
  selectedCars: number[];
  lines: ExplorerLine[];
  /** Lines left out by the cap on the stint axis. */
  hiddenLines: number;
  stints: ExplorerStint[];
  occupancy: ExplorerOccupancy[];
  pitStops: ExplorerPitStop[];
  metrics: ExplorerMetricOption[];
  metricLines: ExplorerMetricLine[];
  /** Why a metric line is missing (no data, unavailable), for the chart to say. */
  metricNote: string | null;
}
