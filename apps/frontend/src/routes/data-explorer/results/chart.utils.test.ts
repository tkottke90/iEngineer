import { describe, expect, it } from 'vitest';
import {
  domainOf,
  formatValue,
  gapRuns,
  groupLabel,
  nearestPoint,
  seriesColour,
  withMissingSteps,
  parseBound,
} from './chart.utils';

const line = (points: [number, number | null][]) => ({
  groups: [],
  points: points.map(([x, y]) => ({ x, y })),
});

describe('domainOf', () => {
  it('spans every point, with room above and below', () => {
    expect(
      domainOf([
        line([
          [1, 90],
          [3, 100],
        ]),
      ]),
    ).toEqual({ x: [1, 3], y: [89.5, 100.5] });
  });

  it('widens nothing for a gap', () => {
    expect(
      domainOf([
        line([
          [1, 10],
          [2, null],
          [3, 20],
        ]),
      ]).y,
    ).toEqual([9.5, 20.5]);
  });

  it('gives a flat line some height', () => {
    expect(domainOf([line([[1, 50]])])).toEqual({ x: [1, 2], y: [47.5, 52.5] });
  });

  it('gives a unit domain to nothing at all', () => {
    expect(domainOf([])).toEqual({ x: [0, 1], y: [0, 1] });
  });
});

describe('gapRuns', () => {
  it('runs from the last value before a gap to the next value after it', () => {
    expect(
      gapRuns(
        line([
          [1, 1],
          [2, null],
          [3, null],
          [4, 1],
        ]).points,
      ),
    ).toEqual([[1, 4]]);
  });

  it('runs to the last point when the line ends in a gap', () => {
    expect(
      gapRuns(
        line([
          [1, 1],
          [2, null],
        ]).points,
      ),
    ).toEqual([[1, 2]]);
  });

  it('gives no runs to a line without gaps', () => {
    expect(gapRuns(line([[1, 1]]).points)).toEqual([]);
  });
});

describe('nearestPoint', () => {
  it('gives the point closest along the axis', () => {
    expect(
      nearestPoint(
        line([
          [1, 1],
          [4, 2],
        ]).points,
        3.2,
      ),
    ).toEqual({ x: 4, y: 2 });
  });

  it('gives null without points', () => {
    expect(nearestPoint([], 1)).toBeNull();
  });
});

describe('labels and values', () => {
  it('joins a group’s labels', () => {
    expect(
      groupLabel(
        [
          { dimension: 'driver', id: 'a', label: 'Alice' },
          { dimension: 'session', id: 'k', label: 'Spa · 17 Dec' },
        ],
        'lap_time',
      ),
    ).toBe('Alice · Spa · 17 Dec');
  });

  it('names an ungrouped line by its field', () => {
    expect(groupLabel([], 'lap time')).toBe('lap time');
  });

  it('formats a lap time as minutes and seconds', () => {
    expect(formatValue('lap_time', 92.5)).toBe('1:32.500');
    expect(formatValue('lap_time', 45.25)).toBe('45.250');
  });

  it('formats other values with at most three decimals', () => {
    expect(formatValue('fuel_used', 2.123456)).toBe('2.123');
    expect(formatValue('position', 3)).toBe('3');
  });

  it('formats no data as such, never 0', () => {
    expect(formatValue('fuel_used', null)).toBe('No data');
  });

  it('colours lines in order, then the neutral past the palette', () => {
    expect(seriesColour(0)).toBe('var(--series-1)');
    expect(seriesColour(8)).toBe('var(--series-other)');
  });
});
describe('withMissingSteps', () => {
  it('breaks a line at each step it has no point for', () => {
    expect(
      withMissingSteps([
        { x: 1, y: 90 },
        { x: 4, y: 91 },
      ]).map((p) => [p.x, p.y]),
    ).toEqual([
      [1, 90],
      [2, null],
      [3, null],
      [4, 91],
    ]);
  });
});

describe('parseBound', () => {
  it('reads seconds, or minutes and seconds', () => {
    expect(parseBound('101.5')).toBe(101.5);
    expect(parseBound('1:41.5')).toBe(101.5);
    expect(parseBound('fast')).toBeNull();
  });
});
