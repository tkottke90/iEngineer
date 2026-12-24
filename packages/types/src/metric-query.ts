import type { ExploreFilter, ExploreQuery } from './explore.js';
import type { MetricDefinition, MetricFilter } from './metrics.js';

// A Data Explorer query and a saved metric, each to the other (Docs/Specs/metric-builder.md §2). A metric reads the
// session an overlay shows and the car an alias picks, so a query's sessions and car or driver filters do not carry.

/** The newest points a saved series keeps, as the metric default. */
export const SAVED_SERIES_LIMIT = 60;

/** What a query had that a metric leaves out. */
export type DroppedPart = 'sessions' | 'cars' | 'driverId';

export type QueryToDefinition =
  | { ok: true; definition: MetricDefinition; dropped: DroppedPart[] }
  /** A grouped query is a table, a shape saved metrics do not have yet; a metric's series is by lap or stint. */
  | { ok: false; reason: 'grouped' | 'axis' };

/** The filter without the car and driver an alias supplies. */
function aliasFree(filter: MetricFilter | ExploreFilter): MetricFilter & ExploreFilter {
  const { driverId: _driver, ...rest } = filter;
  delete (rest as MetricFilter).carIdx;
  delete (rest as ExploreFilter).cars;
  return rest;
}

export function queryToDefinition(query: ExploreQuery): QueryToDefinition {
  if (query.groupBy.length > 0) return { ok: false, reason: 'grouped' };
  if (query.axis && query.axis !== 'lap' && query.axis !== 'stint')
    return { ok: false, reason: 'axis' };
  const dropped: DroppedPart[] = [];
  if (query.sessions.length > 0) dropped.push('sessions');
  if (query.filter.cars != null && query.filter.cars.length > 0) dropped.push('cars');
  if (query.filter.driverId != null) dropped.push('driverId');

  const definition: MetricDefinition = {
    source: query.source,
    field: query.field,
    aggregation: query.aggregation,
    filter: aliasFree(query.filter),
    window: query.window,
  };
  if (query.aggregation === 'percentile' && query.p !== undefined) definition.p = query.p;
  if (query.axis) {
    definition.shape = 'series';
    definition.groupBy = query.axis;
    if (query.rolling) definition.rolling = query.rolling;
    else if (query.cumulative) definition.cumulative = true;
    definition.limit = SAVED_SERIES_LIMIT;
  }
  return { ok: true, definition, dropped };
}

/** A metric as a query over the caller's newest session. Every metric is a valid query, so nothing is lost. */
export function definitionToQuery(def: MetricDefinition): ExploreQuery {
  const query: ExploreQuery = {
    source: def.source,
    field: def.field,
    aggregation: def.aggregation,
    sessions: [],
    filter: aliasFree(def.filter),
    window: def.window,
    groupBy: [],
  };
  if (def.aggregation === 'percentile' && def.p !== undefined) query.p = def.p;
  if (def.shape === 'series' && def.groupBy) {
    query.axis = def.groupBy;
    if (def.rolling) query.rolling = def.rolling;
    else if (def.cumulative) query.cumulative = true;
  }
  return query;
}
