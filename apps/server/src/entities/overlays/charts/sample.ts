// Fixed sample data for `?source=sample`, so a chart can be designed with no session.
import type { CompareRow, StintPoint } from './svg.js';

export const SAMPLE_ROWS: readonly CompareRow[] = [
  { label: 'You', name: 'A. Rivera', seconds: 92.41 },
  { label: 'Ahead', name: 'M. Rossi', seconds: 92.18 },
  { label: 'Behind', name: 'S. Okafor', seconds: 92.67 },
  { label: 'Leader', name: 'J. Novak', seconds: 91.94 },
];

export const SAMPLE_NAMES: ReadonlyMap<string, string> = new Map([
  ['1', 'Alex Rivera'],
  ['2', 'Priya Nair'],
  ['3', 'Sam Okafor'],
]);

export const SAMPLE_STINTS: readonly StintPoint[] = [
  { stint: 1, driverId: '1', seconds: 92.6, open: false },
  { stint: 2, driverId: '2', seconds: 92.2, open: false },
  { stint: 3, driverId: '3', seconds: 92.9, open: false },
  { stint: 4, driverId: '1', seconds: 92.35, open: true },
];
