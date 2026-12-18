// The Data Explorer's query and its results (Docs/Specs/data-explorer-view.md, contract Docs/Specs/contracts/explore-api.md).

import type { MetricAggregation, MetricSource } from './metrics.js';

/** The metric sources and aggregations: a query is a superset of a metric definition. */
export type ExploreSource = MetricSource;
export type ExploreAggregation = MetricAggregation;
export type ExploreDimension = 'driver' | 'car' | 'class' | 'stint' | 'session';
/**
 * `lapInStint`: laps since the stint began, each stint a line from lap 1. `lapDistance`: laps plus tenths of a lap
 * (Docs/Specs/live-session-charts.md §1).
 */
export type ExploreAxis = 'lap' | 'stint' | 'lapInStint' | 'lapDistance';
export type ExploreShape = 'value' | 'rows' | 'series';

export interface ExploreFilter {
  carClass?: number | null;
  carIdx?: number | null;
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
}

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

interface ExploreResultBase {
  cut: ExploreCut;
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
}

export interface ExploreSeries {
  groups: ExploreGroupValue[];
  points: ExplorePoint[];
}

export interface ExploreSeriesResult extends ExploreResultBase {
  shape: 'series';
  series: ExploreSeries[];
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
