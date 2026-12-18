// Ported from apps/hub-server/src/explorer/build.ts (Docs/Specs/server-explorer-feed.md).
import type { Pool } from 'pg';
import type {
  ExplorerCarSeries,
  ExplorerPoint,
  ExplorerSnapshot,
} from '@iracing-engineer/types';
import { listSessionTargets } from '../metrics/queries.js';
import {
  readCarClasses,
  readLaps,
  readOccupancy,
  readPitStops,
  readRolledUp,
  readSampleRange,
  readSamples,
  readSeries,
  readStints,
} from './queries.js';
import {
  assignStints,
  bucketKey,
  bucketPoints,
  computeIntervals,
  fractionalX,
  type RawSample,
} from '../../utils/explorer-series.utils.js';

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
 * everything. Returns how many rows were read. Shared with the sample rollup (Docs/Specs/data-retention.md §2), so a
 * rolled-up session's points are the ones this builds.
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

/**
 * Read the session and bring `state` up to date: new samples only (chunked), and
 * the small tables whole. A live session leaves its newest tick unread, because
 * the batch holding it may still be landing; a finished one reads everything. A
 * finished session whose samples have rolled up reads its stored points instead
 * (Docs/Specs/data-retention.md §3): the same points this would build.
 */
export async function buildSnapshot(
  pool: Pool,
  sessionKey: string,
  live: boolean,
  state: SampleState,
): Promise<ExplorerSnapshot> {
  const [targets, stints, occupancy, pitStops, rawLaps, carClasses, rolledUp] = await Promise.all([
    listSessionTargets(pool, sessionKey),
    readStints(pool, sessionKey),
    readOccupancy(pool, sessionKey),
    readPitStops(pool, sessionKey),
    readLaps(pool, sessionKey),
    readCarClasses(pool, sessionKey),
    live ? false : readRolledUp(pool, sessionKey),
  ]);

  let series: ExplorerCarSeries[];
  if (rolledUp) {
    series = await readSeries(pool, sessionKey);
  } else {
    await foldSessionSamples(pool, sessionKey, live, state, carClasses);
    series = seriesOf(state);
  }

  return {
    sessionKey,
    live,
    stale: false,
    builtAt: new Date().toISOString(),
    cars: targets.cars,
    drivers: targets.drivers,
    stints,
    occupancy,
    pitStops,
    laps: assignStints(rawLaps, stints),
    series,
  };
}
