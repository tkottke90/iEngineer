import type { ExploreCatalogue } from '@iracing-engineer/types';
import type { SessionSummary } from '@/routes/data-explorer/explore-query.utils';

// A catalogue as GET /api/v1/explore/catalogue answers it, cut to two sources, for the Data Explorer's tests.

const ALL = ['avg', 'min', 'max', 'sum', 'count', 'percentile', 'stddev'] as const;
const NO_SUM = ['avg', 'min', 'max', 'count', 'percentile'] as const;

export const CATALOGUE: ExploreCatalogue = {
  sources: [
    {
      name: 'laps',
      fields: [
        { name: 'lap_time', aggregations: [...ALL, 'first', 'last'], carData: false },
        { name: 'fuel_used', aggregations: [...ALL, 'first', 'last'], carData: true },
      ],
      filters: ['carClass', 'cars', 'driverId', 'stint', 'validForPace', 'validForFuel'],
      dimensions: ['driver', 'car', 'class', 'stint', 'session'],
      axes: ['lap', 'stint', 'lapInStint', 'driverStint'],
      stintWindow: true,
    },
    {
      name: 'car_samples',
      fields: [
        { name: 'position', aggregations: [...NO_SUM], carData: false },
        { name: 'gap_ahead', aggregations: [...NO_SUM], carData: false },
      ],
      filters: ['carClass', 'cars', 'driverId'],
      dimensions: ['driver', 'car', 'class', 'session'],
      axes: ['lap', 'lapDistance'],
      stintWindow: false,
    },
    {
      name: 'telemetry_samples',
      fields: [{ name: 'speed', aggregations: [...NO_SUM], carData: true }],
      filters: ['driverId'],
      dimensions: ['driver', 'session'],
      axes: ['lap', 'lapDistance'],
      stintWindow: false,
    },
  ],
  limits: {
    maxSessions: 3,
    maxGroups: 2,
    maxLines: 20,
    defaultLines: 10,
    maxRows: 200,
    maxPoints: 1000,
    sampleRefetchMs: 10000,
  },
};

export const SESSIONS: SessionSummary[] = [
  { sessionKey: '902:0', trackName: 'Spa', startedAt: '2026-12-17T20:00:00.000Z' },
  { sessionKey: '901:0', trackName: 'Monza', startedAt: '2026-12-10T20:00:00.000Z' },
];
