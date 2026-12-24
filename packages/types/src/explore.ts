// The Data Explorer's query and its results (Docs/Specs/data-explorer-view.md, contract Docs/Specs/contracts/explore-api.md).

import type { MetricAggregation, MetricSource } from './metrics.js';

/** The metric sources and aggregations: a query is a superset of a metric definition. */
export type ExploreSource = MetricSource;
export type ExploreAggregation = MetricAggregation;
export type ExploreDimension = 'driver' | 'car' | 'class' | 'stint' | 'session';
/**
 * `lapInStint`: laps since the stint began, each stint a line from lap 1. `driverStint`: a driver's 1st, 2nd, … stint in
 * the session. `lapDistance`: laps plus tenths of a lap
 * (Docs/Specs/live-session-charts.md §1).
 */
export type ExploreAxis = 'lap' | 'stint' | 'lapInStint' | 'lapDistance' | 'driverStint';
export type ExploreShape = 'value' | 'rows' | 'series';

/**
 * A car worked out on every run from the standings, relative to the caller's car (Docs/Specs/live-session-charts.md
 * §1): the overlay alias names.
 */
export const RELATIVE_PICKS = ['player', 'ahead', 'behind', 'leader', 'classLeader'] as const;
export type RelativePick = (typeof RELATIVE_PICKS)[number];
/** A car by its index in the session, or relative to the caller's. */
export type CarPick = number | RelativePick;
/** The most cars a query picks. */
export const MAX_PICKS = 12;

export interface ExploreFilter {
  carClass?: number | null;
  /** Only these cars. Specific cars need a single session; relative picks work across sessions. */
  cars?: CarPick[] | null;
  driverId?: string | null;
  stint?: number | 'last' | null;
  validForPace?: boolean | null;
  validForFuel?: boolean | null;
}

export type ExploreWindow = { kind: 'all' } | { kind: 'lastN'; n: number } | { kind: 'lastStint' };

/** A declarative query: a superset of a metric definition. Every name is checked against the server's whitelist. */
export interface ExploreQuery {
  source: ExploreSource;
  field: string;
  aggregation: ExploreAggregation;
  /** Percentile only, 0 to 1. */
  p?: number;
  /** 1 to 3 sessions the caller may see; empty: their newest session. */
  sessions: string[];
  filter: ExploreFilter;
  window: ExploreWindow;
  /** Up to 2; with several sessions, `session` is one of them. */
  groupBy: ExploreDimension[];
  axis?: ExploreAxis;
  /** Axis only: a rolling window of this many axis steps. */
  rolling?: number;
  /** Axis only: a running total along the axis. */
  cumulative?: boolean;
  /** Grouped queries only: the K highest (desc) or lowest (asc) groups. */
  topK?: { k: number; order: 'asc' | 'desc' };
  /** Series of cars along `lap` or `lapDistance`: events marked on the chart (Docs/Specs/live-session-charts.md §1). */
  markers?: ExploreMarkerKind[];
  /** Series only: each line's level by this aggregation of the same query, drawn as a reference. */
  reference?: { aggregation: ExploreAggregation; p?: number };
  /**
   * The car the relative picks are worked out around, instead of the caller's own (one session only): Race Control's
   * followed car (Docs/Specs/race-control-insights-drawer.md §1).
   */
  relativeTo?: number;
}

export const MARKER_KINDS = ['pits', 'stints', 'drivers'] as const;
export type ExploreMarkerKind = (typeof MARKER_KINDS)[number];

/** A pit stop, a stint's start or a new driver, at its place on the axis. */
export interface ExploreMarker {
  kind: ExploreMarkerKind;
  sessionKey: string;
  carIdx: number;
  x: number;
  label: string;
}

/** Why a lap on a line is not a clean lap: the in or out lap of a stop, or not valid for pace. */
export type ExploreLapFlag = 'in_lap' | 'out_lap' | 'invalid';

/** One group's value of a dimension: its id, and a label to show. */
export interface ExploreGroupValue {
  dimension: ExploreDimension;
  id: string | null;
  label: string;
}

export interface ExploreCut {
  /** Lines shown of the groups there were. */
  lines?: { shown: number; total: number };
  /** Rows shown of the groups there were. */
  rows?: { shown: number; total: number };
  /** Lines whose points were cut to the limit. */
  points?: number;
}

/** A relative pick that matched no car in a session: the caller has none (`no_car`), or there is none (`none`). */
export interface ExploreUnresolved {
  pick: RelativePick;
  sessionKey: string;
  reason: 'no_car' | 'none';
}

/**
 * What a live result reads, as the persistence queue writes it (Docs/Specs/live-session-charts.md §2): each live session
 * counts the batches of each kind, and a result is stale once a kind it reads has moved on.
 */
export const EXPLORE_KINDS = [
  'laps',
  'stints',
  'pit_stops',
  'occupancy',
  'car_samples',
  'telemetry_samples',
] as const;
export type ExploreKind = (typeof EXPLORE_KINDS)[number];
export type ExploreVersions = Partial<Record<ExploreKind, number>>;

/** `explore:changed`: a live session's rows of some kinds were written. */
export interface ExploreChanged {
  sessionKey: string;
  versions: ExploreVersions;
}

/** The kinds of rows a query reads: its source, and the stints and events its axis, groups and markers need. */
export function kindsOf(query: ExploreQuery): ExploreKind[] {
  const kinds = new Set<ExploreKind>([query.source === 'pit_stops' ? 'pit_stops' : query.source]);
  const stintScoped =
    query.groupBy.includes('stint') ||
    query.axis === 'stint' ||
    query.axis === 'lapInStint' ||
    query.axis === 'driverStint' ||
    query.filter.stint != null ||
    query.window.kind === 'lastStint';
  if (query.source === 'laps' && stintScoped) kinds.add('stints');
  for (const marker of query.markers ?? []) {
    kinds.add(marker === 'pits' ? 'pit_stops' : marker === 'stints' ? 'stints' : 'occupancy');
  }
  return EXPLORE_KINDS.filter((k) => kinds.has(k));
}

interface ExploreResultBase {
  cut: ExploreCut;
  /** A session in it is live: the result is fetched again when its kinds move on. */
  live: boolean;
  /** Each live session's versions the result was computed at. */
  versions: Record<string, ExploreVersions>;
  /** Relative picks that matched no car. */
  unresolved: ExploreUnresolved[];
  /** A car-data field met a session where the caller sees only their own cars. */
  carDataLimited: boolean;
  /** The sessions the query ran over. */
  sessions: string[];
  ms: number;
}

/** No data is `null`, never 0. */
export interface ExploreValueResult extends ExploreResultBase {
  shape: 'value';
  value: number | null;
  samples: number;
}

export interface ExploreRow {
  groups: ExploreGroupValue[];
  value: number | null;
  samples: number;
}

export interface ExploreRowsResult extends ExploreResultBase {
  shape: 'rows';
  rows: ExploreRow[];
}

export interface ExplorePoint {
  x: number;
  y: number | null;
  /** A lap's point on a line of one car's laps, when the lap is not clean. */
  flags?: ExploreLapFlag[];
}

export interface ExploreSeries {
  groups: ExploreGroupValue[];
  points: ExplorePoint[];
  /** A car's line: its index, and the relative picks that chose it. */
  carIdx?: number;
  pick?: RelativePick[];
  /** The line's level by the query's `reference`; null is no data. */
  reference?: number | null;
}

export interface ExploreSeriesResult extends ExploreResultBase {
  shape: 'series';
  series: ExploreSeries[];
  markers?: ExploreMarker[];
}

export type ExploreResult = ExploreValueResult | ExploreRowsResult | ExploreSeriesResult;

export interface ExploreCatalogueField {
  name: string;
  aggregations: ExploreAggregation[];
  /** Car data: shown only for the caller's own cars. */
  carData: boolean;
}

export interface ExploreCatalogueSource {
  name: ExploreSource;
  fields: ExploreCatalogueField[];
  filters: (keyof ExploreFilter)[];
  dimensions: ExploreDimension[];
  axes: ExploreAxis[];
  /** `lastStint` is offered. */
  stintWindow: boolean;
}

export interface ExploreLimits {
  /** A live result over samples is fetched again at most this often. */
  sampleRefetchMs: number;
  maxSessions: number;
  maxGroups: number;
  maxLines: number;
  defaultLines: number;
  maxRows: number;
  maxPoints: number;
}

export interface ExploreCatalogue {
  sources: ExploreCatalogueSource[];
  limits: ExploreLimits;
}
