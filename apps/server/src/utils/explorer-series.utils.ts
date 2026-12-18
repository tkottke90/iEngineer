// Ported from apps/hub-server/src/explorer/series.ts. The session explorer that drew these is gone
// (Docs/Specs/live-session-charts.md §6); the sample rollup folds samples with them, and the explorer's gap fields follow
// `computeIntervals`.
import type { ExplorerPoint } from '@iracing-engineer/types';

/** One `car_samples` row as the explorer reads it. */
export interface RawSample {
  /** Epoch ms. Every car sampled in the same tick shares it. */
  ts: number;
  carIdx: number;
  /** Laps the car has completed. */
  lap: number | null;
  lapDistPct: number | null;
  position: number | null;
  classPosition: number | null;
  gapToLeader: number | null;
  carClassId: number | null;
}

/**
 * x on the fractional-lap axis: laps completed plus the fraction of the lap.
 * The lap counter and the distance wrap in different frames, so read alone a
 * sample can be a whole lap out. Consecutive samples are a small fraction of a
 * lap apart, so with the previous x the candidate nearest to it is the right one.
 * Without it (first sample, or after a gap) the plain sum stands. No distance, no x.
 */
export function fractionalX(
  lap: number | null,
  lapDistPct: number | null,
  prevX: number | null = null,
): number | null {
  if (lap === null || lapDistPct === null || !Number.isFinite(lapDistPct)) return null;
  const base = lap + lapDistPct;
  if (prevX === null) return base;
  let best = base;
  for (const c of [base - 1, base + 1]) if (Math.abs(c - prevX) < Math.abs(best - prevX)) best = c;
  return best;
}

export interface Interval {
  gapAhead: number | null;
  gapBehind: number | null;
  aheadCarIdx: number | null;
  behindCarIdx: number | null;
}

/**
 * Seconds to the car one position ahead and behind, per car, from the samples of
 * one tick. A missing gap or neighbour is null, never 0. Within a class the
 * order is `class_position`; overall it is `position`. Negative differences
 * (the order and the gaps disagree for a tick) clamp to 0, as the overlay
 * `interval` does.
 */
export function computeIntervals(
  tick: readonly RawSample[],
  scope: 'overall' | 'class',
): Map<number, Interval> {
  const order = (s: RawSample) => (scope === 'class' ? s.classPosition : s.position);
  const groups = new Map<number | 'all', Map<number, RawSample>>();
  for (const s of tick) {
    const pos = order(s);
    if (pos === null || pos <= 0) continue;
    const key = scope === 'class' ? (s.carClassId ?? -1) : 'all';
    const g = groups.get(key) ?? new Map<number, RawSample>();
    g.set(pos, s);
    groups.set(key, g);
  }
  const out = new Map<number, Interval>();
  for (const g of groups.values()) {
    for (const [pos, s] of g) {
      const ahead = g.get(pos - 1);
      const behind = g.get(pos + 1);
      const gap = (a: RawSample, b: RawSample) =>
        a.gapToLeader === null || b.gapToLeader === null
          ? null
          : Math.max(0, a.gapToLeader - b.gapToLeader);
      out.set(s.carIdx, {
        gapAhead: ahead ? gap(s, ahead) : null,
        gapBehind: behind ? gap(behind, s) : null,
        aheadCarIdx: ahead?.carIdx ?? null,
        behindCarIdx: behind?.carIdx ?? null,
      });
    }
  }
  return out;
}

const MEAN_FIELDS = [
  'gapToLeader',
  'gapAhead',
  'gapBehind',
  'classGapAhead',
  'classGapBehind',
] as const;
const LAST_FIELDS = [
  'position',
  'classPosition',
  'aheadCarIdx',
  'behindCarIdx',
  'classAheadCarIdx',
  'classBehindCarIdx',
] as const;

/**
 * Which bucket an x falls in. Integer arithmetic: `2.3 / 0.1` is 22.999… in
 * floating point and would land in the bucket of 2.2.
 */
export function bucketKey(x: number, width: number): number {
  return Math.floor(Math.round(x * 1e6) / Math.round(width * 1e6));
}

/**
 * Collapse points into buckets of `width` laps. Gaps are means of the values
 * present; positions and neighbour ids are the last value present. A bucket
 * with no value for a field leaves it null (a gap, never 0). The bucket's x is
 * the x of its last point.
 */
export function bucketPoints(points: readonly ExplorerPoint[], width: number): ExplorerPoint[] {
  if (!(width > 0)) return [...points];
  const out: ExplorerPoint[] = [];
  let cur: ExplorerPoint[] = [];
  let curKey = Number.NaN;
  const flush = () => {
    if (cur.length === 0) return;
    const p: ExplorerPoint = {
      x: cur[cur.length - 1].x,
      position: null,
      classPosition: null,
      gapToLeader: null,
      gapAhead: null,
      gapBehind: null,
      aheadCarIdx: null,
      behindCarIdx: null,
      classGapAhead: null,
      classGapBehind: null,
      classAheadCarIdx: null,
      classBehindCarIdx: null,
    };
    for (const f of MEAN_FIELDS) {
      const vals = cur.map((c) => c[f]).filter((v): v is number => v !== null);
      p[f] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    }
    for (const f of LAST_FIELDS) {
      for (let i = cur.length - 1; i >= 0; i--) {
        const v = cur[i][f];
        if (v !== null) {
          p[f] = v;
          break;
        }
      }
    }
    out.push(p);
    cur = [];
  };
  for (const pt of points) {
    const key = bucketKey(pt.x, width);
    if (key !== curKey) {
      flush();
      curKey = key;
    }
    cur.push(pt);
  }
  flush();
  return out;
}
