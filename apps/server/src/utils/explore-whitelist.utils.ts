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
}

export const EXPLORE_SOURCES: Record<ExploreSource, ExploreSourceSpec> = {
  laps: {
    dimensions: ['driver', 'car', 'class', 'stint', 'session'],
    axes: ['lap', 'stint', 'lapInStint', 'driverStint'],
  },
  stints: {
    dimensions: ['driver', 'car', 'class', 'stint', 'session'],
    axes: ['stint', 'driverStint'],
  },
  pit_stops: { dimensions: ['driver', 'car', 'class', 'session'], axes: ['lap'] },
  car_samples: { dimensions: ['driver', 'car', 'class', 'session'], axes: ['lap', 'lapDistance'] },
  telemetry_samples: { dimensions: ['driver', 'session'], axes: ['lap', 'lapDistance'] },
};

export const DIMENSIONS: readonly ExploreDimension[] = [
  'driver',
  'car',
  'class',
  'stint',
  'session',
];

/** The aggregations a field of a source offers: its own, plus first and last where the source has them. */
export function aggregationsFor(source: ExploreSource, field: string): ExploreAggregation[] {
  const own = SOURCES[source].fields[field]?.aggregations ?? [];
  return SOURCES[source].firstLast ? [...own, 'first', 'last'] : [...own];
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
        // The explorer picks cars (`cars`) where a metric names one (`carIdx`).
        filters: spec.filters.map((f) => (f === 'carIdx' ? 'cars' : f)) as (keyof ExploreFilter)[],
        dimensions: [...EXPLORE_SOURCES[name].dimensions],
        axes: [...EXPLORE_SOURCES[name].axes],
        stintWindow: spec.stintScoped,
      };
    }),
    limits,
  };
}
