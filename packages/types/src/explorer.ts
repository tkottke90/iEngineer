/**
 * A car's position and gap series on the fractional-lap axis, which the server's sample rollup folds samples into
 * (Docs/Specs/data-retention.md). Hand-written: nothing here crosses Redis. Every measured value is nullable, and null
 * is a gap, never zero.
 */

/** One point of a car's series on the fractional-lap axis. */
export interface ExplorerPoint {
  /** Laps completed plus the fraction of the current lap. */
  x: number;
  position: number | null;
  classPosition: number | null;
  gapToLeader: number | null;
  /** Seconds to the car one overall position ahead or behind at the same tick. */
  gapAhead: number | null;
  gapBehind: number | null;
  /** The car one overall position ahead or behind when the interval was taken. */
  aheadCarIdx: number | null;
  behindCarIdx: number | null;
  /** The same, in class order (class position, same class). */
  classGapAhead: number | null;
  classGapBehind: number | null;
  classAheadCarIdx: number | null;
  classBehindCarIdx: number | null;
}

export interface ExplorerCarSeries {
  carIdx: number;
  points: ExplorerPoint[];
}
