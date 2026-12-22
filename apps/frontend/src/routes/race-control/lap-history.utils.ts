import type { LapExclusion, LapRecord, SessionLap, SessionLapStint } from '@iracing-engineer/types';
import { UNKNOWN } from './driver-view.utils';

// The Laps tab's pure helpers (Docs/Specs/race-control-lap-history.md §2).

/** A stint's laps, newest first; `stint` is null when the session has no stint rows. */
export interface LapGroup {
  stint: SessionLapStint | null;
  laps: SessionLap[];
}

/**
 * The fetched laps with the live push's laps over them, by lap number, oldest first. A live lap wins: it is the
 * newest word on that lap. It keeps the fetched lap's driver, since a live record names none.
 */
export function mergeLaps(
  fetched: readonly SessionLap[],
  live: readonly LapRecord[],
): SessionLap[] {
  const byLap = new Map<number, SessionLap>();
  for (const lap of fetched) byLap.set(lap.lap, lap);
  for (const record of live) {
    byLap.set(record.lap, {
      lap: record.lap,
      lapTime: record.lapTime,
      fuelUsed: record.fuelUsed,
      validForPace: record.validForPace,
      validForFuel: record.validForFuel,
      exclusions: [...record.exclusions],
      driverId: byLap.get(record.lap)?.driverId ?? null,
    });
  }
  return [...byLap.values()].sort((a, b) => a.lap - b.lap);
}

/**
 * Laps by stint, newest stint first and newest lap first within each. A lap goes to the stint with the latest start
 * at or before it; one before every stint goes to the oldest, and one past every stint to the newest (the open one,
 * whose row may not be written yet). A stint without a start lap holds none. With no stints that say where they
 * start, every lap is one group.
 */
export function groupByStint(
  stints: readonly SessionLapStint[],
  laps: readonly SessionLap[],
): LapGroup[] {
  const ordered = [...stints].sort((a, b) => a.stintNo - b.stintNo);
  const starts = ordered.filter((s) => s.startLap !== null);
  // No stint says where it starts: the laps cannot be placed, so they stay together rather than vanish.
  if (starts.length === 0) {
    return laps.length === 0 ? [] : [{ stint: null, laps: newestFirst(laps) }];
  }
  const groups = new Map<number, SessionLap[]>(ordered.map((s) => [s.stintNo, []]));

  for (const lap of laps) {
    const home =
      [...starts].reverse().find((s) => (s.startLap as number) <= lap.lap) ?? starts[0] ?? null;
    if (home) groups.get(home.stintNo)!.push(lap);
  }

  const newest = ordered[ordered.length - 1];
  return ordered
    .filter((s) => groups.get(s.stintNo)!.length > 0 || (s === newest && s.endLap === null))
    .reverse()
    .map((s) => ({ stint: s, laps: newestFirst(groups.get(s.stintNo)!) }));
}

function newestFirst(laps: readonly SessionLap[]): SessionLap[] {
  return [...laps].sort((a, b) => b.lap - a.lap);
}

export interface StintAverages {
  /** Seconds, over the laps that count for pace. */
  lapTime: number | null;
  /** Litres a lap, over the laps that count for fuel. */
  fuelPerLap: number | null;
}

export function stintAverages(laps: readonly SessionLap[]): StintAverages {
  return {
    lapTime: mean(laps.filter((l) => l.validForPace).map((l) => l.lapTime)),
    fuelPerLap: mean(laps.filter((l) => l.validForFuel).map((l) => l.fuelUsed)),
  };
}

function mean(values: Array<number | null>): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((sum, v) => sum + v, 0) / known.length;
}

const EXCLUSION_WORDS: Record<LapExclusion, string> = {
  out_lap: 'out lap',
  in_lap: 'in lap',
  pit_road: 'pit road',
  refuel: 'refuel',
  caution: 'caution',
  session_change: 'session change',
  missing_data: 'missing data',
  partial: 'partial',
  outlier: 'outlier',
};

/** Why a lap was left out, in plain words; "pit road" says nothing an in or out lap does not. */
export function noteOf(lap: Pick<SessionLap, 'exclusions'>): string {
  const reasons = lap.exclusions;
  const pitLap = reasons.includes('in_lap') || reasons.includes('out_lap');
  return reasons
    .filter((r) => !(pitLap && r === 'pit_road'))
    .map((r) => EXCLUSION_WORDS[r])
    .join(', ');
}

/** What a lap counts towards, for screen readers: the table dims what does not count. */
export function countedLabel(lap: Pick<SessionLap, 'validForPace' | 'validForFuel'>): string {
  if (lap.validForPace && lap.validForFuel) return 'counts for pace and fuel';
  if (lap.validForPace) return 'counts for pace only';
  if (lap.validForFuel) return 'counts for fuel only';
  return 'not counted';
}

/** The pace trend in words: negative is faster. */
export function trendText(trendPerLap: number | null): string {
  if (trendPerLap === null) return UNKNOWN;
  const size = Math.abs(trendPerLap).toFixed(2);
  if (size === '0.00') return 'steady';
  return `${size} s/lap ${trendPerLap < 0 ? 'faster' : 'slower'}`;
}

/** Litres to two places, or the unknown mark. */
export function formatLitres(litres: number | null): string {
  return litres === null ? UNKNOWN : litres.toFixed(2);
}
