import type { MetricDefinition } from './types.js';

export interface BuiltinMetric {
  name: string;
  description: string;
  definition: MetricDefinition;
}

const pace = { validForPace: true } as const;

/** Seeded at startup. Immutable in the store; clone one to change it. */
export const BUILTINS: BuiltinMetric[] = [
  {
    name: 'Average lap time',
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
    name: 'Pit time',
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
