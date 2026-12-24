// Ported from apps/hub-server/src/metrics/builtins.ts (Docs/Specs/server-metrics.md).
import type { MetricDefinition } from '../../types/metrics.js';

export interface BuiltinMetric {
  name: string;
  /** The key overlay templates use. Built-ins ship exposed. */
  slug: string;
  description: string;
  definition: MetricDefinition;
}

const pace = { validForPace: true } as const;

/** Seeded at startup. Immutable in the store; clone one to change it. */
export const BUILTINS: BuiltinMetric[] = [
  {
    name: 'Average lap time',
    slug: 'avg_lap',
    description: 'Mean lap time over valid-for-pace laps (in and out laps and outliers excluded).',
    definition: {
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      filter: pace,
      window: { kind: 'all' },
    },
  },
  {
    name: 'Best lap',
    slug: 'best_lap',
    description: 'Fastest valid-for-pace lap.',
    definition: {
      source: 'laps',
      field: 'lap_time',
      aggregation: 'min',
      filter: pace,
      window: { kind: 'all' },
    },
  },
  {
    name: 'Stint average',
    slug: 'stint_avg',
    description:
      'Mean lap time over valid-for-pace laps of the last stint (the one in progress, if any).',
    definition: {
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      filter: pace,
      window: { kind: 'lastStint' },
    },
  },
  {
    name: 'Average by stint',
    slug: 'avg_by_stint',
    description: 'Mean lap time of each stint, over valid-for-pace laps.',
    definition: {
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      filter: pace,
      window: { kind: 'all' },
      shape: 'series',
      groupBy: 'stint',
    },
  },
  {
    name: 'Pit time',
    slug: 'pit_time',
    description: 'Mean pit stop duration (pit entry to exit), all stops.',
    definition: {
      source: 'pit_stops',
      field: 'duration_s',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
    },
  },
];
