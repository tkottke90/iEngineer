import type {
  ExploreAxis,
  ExploreGroupValue,
  ExplorePoint,
  ExploreSeries,
} from '@iracing-engineer/types';

// Pure helpers for the result views, ported from the hub's session explorer (apps/hub-server/src/pages/explorer/model.ts).

/** Series colours in index.css; lines past the palette share the neutral one rather than cycling. */
export const SERIES_COLOURS = 8;

export const seriesColour = (index: number): string =>
  index < SERIES_COLOURS ? `var(--series-${index + 1})` : 'var(--series-other)';

export interface Domain {
  x: [number, number];
  y: [number, number];
}

/** The y axis on auto: the lines' extent, and zero too when lines drop to it. */
export function autoYDomain(series: readonly ExploreSeries[], zero: boolean): [number, number] {
  const [min, max] = domainOf(series).y;
  return zero ? [Math.min(0, min), Math.max(0, max)] : [min, max];
}

/** An axis bound as typed: a number, or minutes and seconds (`1:42.5`). Null when it is neither. */
export function parseBound(text: string): number | null {
  const m = /^\s*(?:(\d+):)?(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2]);
}

/** The x and y extent of every line's points; a null y is a gap, not 0, and widens nothing. */
export function domainOf(series: readonly ExploreSeries[]): Domain {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const s of series) {
    for (const p of s.points) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y !== null) {
        if (p.y < y0) y0 = p.y;
        if (p.y > y1) y1 = p.y;
      }
    }
    // A reference line must fit too (Docs/Specs/live-session-charts.md §4).
    if (s.reference != null) {
      if (s.reference < y0) y0 = s.reference;
      if (s.reference > y1) y1 = s.reference;
    }
  }
  if (!Number.isFinite(x0)) return { x: [0, 1], y: [0, 1] };
  if (x0 === x1) x1 = x0 + 1;
  if (!Number.isFinite(y0)) return { x: [x0, x1], y: [0, 1] };
  // A flat line still gets some height, and every line some room above and below.
  const pad = y0 === y1 ? Math.abs(y0) * 0.05 || 1 : (y1 - y0) * 0.05;
  return { x: [x0, x1], y: [y0 - pad, y1 + pad] };
}

/** The x ranges where a line has no value: from the last point with a value to the next. */
export function gapRuns(points: readonly ExplorePoint[]): [number, number][] {
  const runs: [number, number][] = [];
  let start: number | null = null;
  let last = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.y === null) {
      if (start === null) start = i > 0 ? points[i - 1].x : p.x;
      last = p.x;
    } else if (start !== null) {
      runs.push([start, p.x]);
      start = null;
    }
  }
  if (start !== null) runs.push([start, last]);
  return runs;
}

/** The distance between neighbouring x values: whole laps and stints, or the lap distance's bucket. */
export function stepOf(series: readonly ExploreSeries[], axis: ExploreAxis): number {
  if (axis !== 'lapDistance') return 1;
  let step = Infinity;
  for (const s of series) {
    for (let i = 1; i < s.points.length; i++) {
      const d = s.points[i].x - s.points[i - 1].x;
      if (d > 0 && d < step) step = d;
    }
  }
  return Number.isFinite(step) ? step : 1;
}

/**
 * Points with a null at each step missing between them, and between `from` and `to` when given. A result is sparse: a
 * stretch a line has no rows for has no points at all.
 */
export function withMissingSteps(
  points: readonly ExplorePoint[],
  step = 1,
  from = points[0]?.x,
  to = points.at(-1)?.x,
): ExplorePoint[] {
  if (points.length === 0) return [];
  const out: ExplorePoint[] = [];
  // Half a step of slack, for the lap distance's fractions.
  const fill = (after: number, before: number) => {
    for (let x = after + step; x < before - step / 2; x += step) out.push({ x, y: null });
  };
  let last = from! - step;
  for (const p of points) {
    fill(last, p.x);
    out.push(p);
    last = p.x;
  }
  fill(last, to! + step);
  return out;
}

export function nearestPoint(points: readonly ExplorePoint[], x: number): ExplorePoint | null {
  let best: ExplorePoint | null = null;
  let d = Infinity;
  for (const p of points) {
    const dd = Math.abs(p.x - x);
    if (dd < d) {
      d = dd;
      best = p;
    }
  }
  return best;
}

/** A group's name: its dimensions' labels joined, or the field when the result has no groups. */
export function groupLabel(groups: readonly ExploreGroupValue[], fallback: string): string {
  return groups.length ? groups.map((g) => g.label).join(' · ') : fallback;
}

/** A value as the field reads: a lap time as m:ss.sss, anything else with at most three decimals. */
export function formatValue(field: string, v: number | null): string {
  if (v === null) return 'No data';
  if (field === 'lap_time') {
    const m = Math.floor(v / 60);
    const s = (v - m * 60).toFixed(3).padStart(6, '0');
    return m > 0 ? `${m}:${s}` : (v - m * 60).toFixed(3);
  }
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3)));
}

const AXIS_LABELS: Record<ExploreAxis, string> = {
  lap: 'Lap',
  stint: 'Stint',
  lapInStint: 'Lap in stint',
  driverStint: 'Driver stint',
  lapDistance: 'Lap (distance)',
};

/** The x axis's caption. */
export const axisLabel = (axis: ExploreAxis) => AXIS_LABELS[axis];

/** An x value as the axis reads it: tenths of a lap on the lap distance, whole numbers elsewhere. */
export const formatX = (axis: ExploreAxis, x: number) =>
  axis === 'lapDistance' ? x.toFixed(1) : String(Math.round(x));
