import type { Pool } from 'pg';
import type { ExplorerCarSeries, ExplorerPoint } from '@iracing-engineer/types';
import {
  bucketKey,
  bucketPoints,
  computeIntervals,
  fractionalX,
  type RawSample,
} from '../../utils/explorer-series.utils.js';

// A session's car samples folded into each car's 0.1-lap points, with the gaps to its neighbours: what the rollup
// stores in car_sample_buckets (Docs/Specs/data-retention.md §1). Moved from the session explorer, which drew these
// points, when it was removed (Docs/Specs/live-session-charts.md §6).

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Cache resolution of a car's series, in laps. */
export const CACHE_BUCKET_LAPS = 0.1;
/** Time range read per query, so the first build of a long session fits the statement timeout. */
const CHUNK_MS = 30 * 60 * 1000;

interface CarAccumulator {
  closed: ExplorerPoint[];
  /** Fine points of the newest, still open bucket. */
  open: ExplorerPoint[];
  lastX: number | null;
}

/** What survives between rebuilds of a live session, so a rebuild reads only new rows. */
export interface SampleState {
  watermark: number | null;
  cars: Map<number, CarAccumulator>;
}

export function newSampleState(): SampleState {
  return { watermark: null, cars: new Map() };
}

const blank = (x: number): ExplorerPoint => ({
  x,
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
});

/** Fold ticks of raw samples into each car's accumulator. */
export function foldSamples(state: SampleState, samples: readonly RawSample[]): void {
  const ticks = new Map<number, RawSample[]>();
  for (const s of samples) {
    const t = ticks.get(s.ts) ?? [];
    t.push(s);
    ticks.set(s.ts, t);
  }
  const fresh = new Map<number, ExplorerPoint[]>();
  for (const ts of [...ticks.keys()].sort((a, b) => a - b)) {
    const tick = ticks.get(ts)!;
    const overall = computeIntervals(tick, 'overall');
    const inClass = computeIntervals(tick, 'class');
    for (const s of tick) {
      const acc = state.cars.get(s.carIdx) ?? { closed: [], open: [], lastX: null };
      state.cars.set(s.carIdx, acc);
      const x = fractionalX(s.lap, s.lapDistPct, acc.lastX);
      // No distance, no place on the axis: the series breaks here.
      if (x === null) {
        acc.lastX = null;
        continue;
      }
      acc.lastX = x;
      const o = overall.get(s.carIdx);
      const c = inClass.get(s.carIdx);
      const p = blank(x);
      p.position = s.position;
      p.classPosition = s.classPosition;
      p.gapToLeader = s.gapToLeader;
      if (o) {
        p.gapAhead = o.gapAhead;
        p.gapBehind = o.gapBehind;
        p.aheadCarIdx = o.aheadCarIdx;
        p.behindCarIdx = o.behindCarIdx;
      }
      if (c) {
        p.classGapAhead = c.gapAhead;
        p.classGapBehind = c.gapBehind;
        p.classAheadCarIdx = c.aheadCarIdx;
        p.classBehindCarIdx = c.behindCarIdx;
      }
      const list = fresh.get(s.carIdx) ?? [];
      list.push(p);
      fresh.set(s.carIdx, list);
    }
  }
  for (const [carIdx, points] of fresh) {
    const acc = state.cars.get(carIdx)!;
    const all = [...acc.open, ...points];
    const buckets = bucketPoints(all, CACHE_BUCKET_LAPS);
    const lastKey = bucketKey(all[all.length - 1].x, CACHE_BUCKET_LAPS);
    acc.closed.push(...buckets.slice(0, -1));
    acc.open = all.filter((p) => bucketKey(p.x, CACHE_BUCKET_LAPS) === lastKey);
  }
}

/** Each car's series so far: its finished buckets and its open one, by car. */
export function seriesOf(state: SampleState): ExplorerCarSeries[] {
  return [...state.cars.entries()]
    .sort(([a], [b]) => a - b)
    .map(([carIdx, acc]) => ({
      carIdx,
      points: [...acc.closed, ...bucketPoints(acc.open, CACHE_BUCKET_LAPS)],
    }));
}

/**
 * Fold a session's raw car samples into `state`: new samples only, in time chunks that fit the statement timeout. A
 * live session leaves its newest tick unread, because the batch holding it may still be landing; a finished one reads
 * everything. Returns how many rows were read. The rollup's points are the ones this builds.
 */
export async function foldSessionSamples(
  pool: Pool,
  sessionKey: string,
  live: boolean,
  state: SampleState,
  carClasses: Map<number, number | null>,
): Promise<number> {
  const range = await readSampleRange(pool, sessionKey);
  if (!range) return 0;
  let read = 0;
  const upTo = live ? range.max - 1 : range.max;
  let from = state.watermark ?? range.min - 1;
  while (from < upTo) {
    const to = Math.min(from + CHUNK_MS, upTo);
    const samples = await readSamples(pool, sessionKey, from, to, carClasses);
    read += samples.length;
    foldSamples(state, samples);
    from = to;
  }
  state.watermark = Math.max(state.watermark ?? 0, upTo);
  return read;
}

export async function readCarClasses(
  pool: Pool,
  sessionKey: string,
): Promise<Map<number, number | null>> {
  const { rows } = await pool.query(
    `SELECT car_idx, car_class_id FROM session_cars WHERE session_key = $1`,
    [sessionKey],
  );
  return new Map(rows.map((r) => [r.car_idx as number, num(r.car_class_id)]));
}

export interface SampleRange {
  min: number;
  max: number;
}

/** First and last sample time of a session, as epoch ms; null when it has none. */
export async function readSampleRange(pool: Pool, sessionKey: string): Promise<SampleRange | null> {
  const { rows } = await pool.query(
    `SELECT min(ts) AS lo, max(ts) AS hi FROM car_samples WHERE session_key = $1`,
    [sessionKey],
  );
  const r = rows[0];
  return r?.lo ? { min: r.lo.getTime(), max: r.hi.getTime() } : null;
}

/**
 * Samples with `after < ts <= upTo` (epoch ms), ordered by tick. The caller
 * chunks the time range so each read fits the pool's statement timeout.
 */
export async function readSamples(
  pool: Pool,
  sessionKey: string,
  after: number,
  upTo: number,
  carClasses: Map<number, number | null>,
): Promise<RawSample[]> {
  const { rows } = await pool.query(
    `SELECT ts, car_idx, lap, lap_dist_pct, position, class_position, gap_to_leader
       FROM car_samples
      WHERE session_key = $1 AND ts > $2 AND ts <= $3
      ORDER BY ts, car_idx`,
    [sessionKey, new Date(after), new Date(upTo)],
  );
  return rows.map((r) => ({
    ts: r.ts.getTime(),
    carIdx: r.car_idx,
    lap: num(r.lap),
    lapDistPct: num(r.lap_dist_pct),
    position: num(r.position),
    classPosition: num(r.class_position),
    gapToLeader: num(r.gap_to_leader),
    carClassId: carClasses.get(r.car_idx) ?? null,
  }));
}
