import type {
  ExploreAggregation,
  ExploreAxis,
  ExploreCatalogue,
  ExploreDimension,
  ExploreFilter,
  ExploreLimits,
  ExploreSource,
} from '@iracing-engineer/types';
import { SOURCES } from './metrics-whitelist.utils.js';

/**
 * The Data Explorer's additions to the metric whitelist (Docs/Specs/data-explorer-view.md §1): per source, the dimensions
 * it can group by and the axes it can draw along. Fields, filters and aggregations stay the metric whitelist's
 * (`SOURCES`), so a query and a metric answer the same question the same way.
 */
interface ExploreSourceSpec {
  dimensions: readonly ExploreDimension[];
  axes: readonly ExploreAxis[];
  /**
   * `first` and `last` are offered. Only on boundary sources: over a rolled-up session's samples they would be a tenth
   * of a lap's mean, not a sample.
   */
  firstLast: boolean;
}

export const EXPLORE_SOURCES: Record<ExploreSource, ExploreSourceSpec> = {
  laps: { dimensions: ['driver', 'car', 'class', 'stint', 'session'], axes: ['lap', 'stint'], firstLast: true },
  stints: { dimensions: ['driver', 'car', 'class', 'stint', 'session'], axes: ['stint'], firstLast: true },
  pit_stops: { dimensions: ['driver', 'car', 'class', 'session'], axes: ['lap'], firstLast: true },
  car_samples: { dimensions: ['driver', 'car', 'class', 'session'], axes: ['lap'], firstLast: false },
  telemetry_samples: { dimensions: ['driver', 'session'], axes: ['lap'], firstLast: false },
};

export const DIMENSIONS: readonly ExploreDimension[] = ['driver', 'car', 'class', 'stint', 'session'];

/** The aggregations a field of a source offers to the explorer: the metric's, plus first and last where they apply. */
export function aggregationsFor(source: ExploreSource, field: string): ExploreAggregation[] {
  const own = SOURCES[source].fields[field]?.aggregations ?? [];
  return EXPLORE_SOURCES[source].firstLast ? [...own, 'first', 'last'] : [...own];
}

/** Every choice the explorer page offers, from the whitelist: the page restates none of it. */
export function catalogue(limits: ExploreLimits): ExploreCatalogue {
  return {
    sources: (Object.keys(EXPLORE_SOURCES) as ExploreSource[]).map((name) => {
      const spec = SOURCES[name];
      return {
        name,
        fields: Object.entries(spec.fields).map(([field, f]) => ({
          name: field,
          aggregations: aggregationsFor(name, field),
          carData: 'carData' in f && f.carData === true,
        })),
        filters: [...spec.filters] as (keyof ExploreFilter)[],
        dimensions: [...EXPLORE_SOURCES[name].dimensions],
        axes: [...EXPLORE_SOURCES[name].axes],
        stintWindow: spec.stintScoped,
      };
    }),
    limits,
  };
}
