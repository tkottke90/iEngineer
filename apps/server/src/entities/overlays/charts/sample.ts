// Fixed sample data for `?source=sample`, so a chart can be designed with no session.
import type { CompareRow, LineSeries, StintPoint } from './svg.js';

export const SAMPLE_ROWS: readonly CompareRow[] = [
  { label: 'P3', name: 'A. Rivera', seconds: 92.41 },
  { label: 'P2', name: 'M. Rossi', seconds: 92.18 },
  { label: 'P4', name: 'S. Okafor', seconds: 92.67 },
  { label: 'P1', name: 'J. Novak', seconds: 91.94 },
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

const laps = (...seconds: (number | null)[]) =>
  seconds.flatMap((y, i) => (y === null ? [] : [{ x: 10 + i, y }]));

/** Lap 15 is missing from the first line, to show a gap. */
export const SAMPLE_LINES: readonly LineSeries[] = [
  {
    label: 'P3 A. Rivera',
    points: laps(92.6, 92.4, 92.5, 92.3, 92.4, null, 92.7, 92.3, 92.2, 92.35),
    partial: false,
  },
  {
    label: 'P2 M. Rossi',
    points: laps(92.3, 92.2, 92.4, 92.1, 92.2, 92.3, 92.2, 92.5, 92.1, 92.2),
    partial: false,
  },
  { label: 'P4 S. Okafor', points: laps(92.8, 92.7, 92.9, 92.6, 92.8, 92.7), partial: false },
  { label: 'P1 J. Novak', points: laps(92.0, 91.9, 92.1, 92.0, 91.8, 92.0), partial: false },
];
