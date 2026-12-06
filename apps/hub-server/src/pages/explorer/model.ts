import type {
  ExplorerLine,
  ExplorerLinePoint,
  ExplorerPointKey,
  ExplorerSlice,
} from '@iracing-engineer/types';

/** Categorical slots in the validated palette; a ninth entity is never a new hue. */
export const SLOTS = 8;

export interface Entity {
  key: string;
  label: string;
  /** 0 to 7, or null for the shared "other" grey. */
  slot: number | null;
}

const entityKey = (l: ExplorerLine): string => l.driverId ?? `car${l.carIdx}`;

export function carLabel(slice: ExplorerSlice, carIdx: number): string {
  const c = slice.cars.find((x) => x.carIdx === carIdx);
  return c?.carNumber ? `#${c.carNumber}` : `car ${carIdx}`;
}

export function driverLabel(slice: ExplorerSlice, driverId: string): string {
  return slice.drivers.find((d) => d.driverId === driverId)?.driverName ?? `driver ${driverId}`;
}

/**
 * One entity per driver (stint lines) or per car (session lines), coloured by
 * order of first appearance and never cycled: the colour follows the entity, so
 * a line keeps its hue while others come and go below the cap.
 */
export function entitiesOf(slice: ExplorerSlice): Map<string, Entity> {
  const out = new Map<string, Entity>();
  for (const l of slice.lines) {
    const key = entityKey(l);
    if (out.has(key)) continue;
    const idx = out.size;
    out.set(key, {
      key,
      label: l.driverId ? driverLabel(slice, l.driverId) : carLabel(slice, l.carIdx),
      slot: idx < SLOTS ? idx : null,
    });
  }
  return out;
}

export const entityOf = (slice: ExplorerSlice, l: ExplorerLine): string => entityKey(l);

/** Stint lines of one driver are told apart by dash, since colour already says who. */
const DASHES = ['', '7 4', '2 4', '9 4 2 4'];
export function dashFor(stintNo: number | null): string | undefined {
  if (stintNo === null) return undefined;
  return DASHES[(stintNo - 1 + DASHES.length * 1000) % DASHES.length] || undefined;
}

export function lineLabel(slice: ExplorerSlice, l: ExplorerLine): string {
  const who = l.driverId ? driverLabel(slice, l.driverId) : carLabel(slice, l.carIdx);
  const car = l.driverId ? ` ${carLabel(slice, l.carIdx)}` : '';
  return l.stintNo === null ? who : `${who}${car} · stint ${l.stintNo}`;
}

/** A lap point drawn off the clean pace line (in, out or invalid lap). */
export const isFlagged = (p: ExplorerLinePoint): boolean => (p.flags?.length ?? 0) > 0;

export function visiblePoints(l: ExplorerLine, showFlagged: boolean): ExplorerLinePoint[] {
  return showFlagged ? l.points : l.points.filter((p) => !isFlagged(p));
}

export interface Domain {
  x: [number, number];
  y: [number, number];
}

/** Axis ranges from what is drawn. Lower is better for positions and gaps' order, so the axis flips. */
export function domainOf(slice: ExplorerSlice, showFlagged: boolean): Domain {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const l of slice.lines) {
    for (const p of visiblePoints(l, showFlagged)) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y !== null) {
        if (p.y < y0) y0 = p.y;
        if (p.y > y1) y1 = p.y;
      }
    }
  }
  for (const m of slice.metricLines) {
    if (m.value !== null) {
      y0 = Math.min(y0, m.value);
      y1 = Math.max(y1, m.value);
    }
  }
  if (!Number.isFinite(x0)) return { x: [0, 1], y: [0, 1] };
  if (!Number.isFinite(y0)) {
    y0 = 0;
    y1 = 1;
  }
  const pad = (y1 - y0) * 0.08 || 1;
  const isRank = slice.point === 'position' || slice.point === 'class_position';
  const lo = isRank ? Math.max(1, Math.floor(y0 - 1)) : y0 - pad;
  const hi = isRank ? Math.ceil(y1 + 1) : y1 + pad;
  return { x: [x0, x1 === x0 ? x0 + 1 : x1], y: [lo, hi] };
}

/** Ranks read best with P1 on top; gaps and times grow upwards. */
export const flipsY = (point: ExplorerPointKey): boolean =>
  point === 'position' || point === 'class_position';

/** Lines that have no value at all: named under the chart, not hatched across it. */
export function emptyLines(slice: ExplorerSlice, showFlagged: boolean): ExplorerLine[] {
  return slice.lines.filter((l) => !visiblePoints(l, showFlagged).some((p) => p.y !== null));
}

/** x ranges where a line has no value, for the "no data" hatch. */
export function gapRuns(points: readonly ExplorerLinePoint[]): [number, number][] {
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

export function nearestPoint(
  points: readonly ExplorerLinePoint[],
  x: number,
): ExplorerLinePoint | null {
  let best: ExplorerLinePoint | null = null;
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

export function formatPoint(point: ExplorerPointKey, v: number | null): string {
  if (v === null) return 'no data';
  switch (point) {
    case 'lap_time': {
      const m = Math.floor(v / 60);
      const s = (v - m * 60).toFixed(3).padStart(6, '0');
      return m > 0 ? `${m}:${s}` : s;
    }
    case 'fuel_used':
      return `${v.toFixed(2)} L`;
    case 'position':
    case 'class_position':
      return `P${Math.round(v)}`;
    default:
      return `${v.toFixed(1)} s`;
  }
}

export const POINT_LABELS: Record<ExplorerPointKey, string> = {
  lap_time: 'Lap time',
  fuel_used: 'Fuel per lap',
  position: 'Position',
  class_position: 'Class position',
  gap_to_leader: 'Gap to leader',
  gap_ahead: 'Gap to car ahead',
  gap_behind: 'Gap to car behind',
};
