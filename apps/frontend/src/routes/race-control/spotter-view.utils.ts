import type { CarState, CarStatus, RaceState } from '@iracing-engineer/types';
import { UNKNOWN } from './driver-view.utils';

const TROUBLE: ReadonlySet<CarStatus> = new Set(['off_track', 'stopped', 'slow', 'towing']);

export function isTrouble(status: CarStatus | undefined): boolean {
  return status !== undefined && TROUBLE.has(status);
}

export const STATUS_LABEL: Record<CarStatus, string> = {
  racing: '',
  pit: 'PIT',
  out: 'OUT',
  off_track: 'OFF TRACK',
  stopped: 'STOPPED',
  slow: 'SLOW',
  towing: 'TOWING',
};

/** The lap time on-track distance is turned into seconds with: last lap, else best, else iRacing's estimate. */
export function referenceLapTime(car: CarState): number | null {
  if (car.lastLapTime > 0) return car.lastLapTime;
  if (car.bestLapTime > 0) return car.bestLapTime;
  if (car.estimatedLapTime > 0) return car.estimatedLapTime;
  return null;
}

const inWorld = (car: CarState) => car.status !== 'out';
/** On track somewhere: in the world and not being towed (a towed car's lap position is where it was, not where it is). */
const onTrack = (car: CarState) => inWorld(car) && car.status !== 'towing';
const progress = (car: CarState) => car.lapCompleted + car.lapDistPct;

/** On-track distance from `from` to `car` in laps, wrapped into (−0.5, 0.5]: positive is ahead. */
function trackOffset(car: CarState, from: CarState): number {
  let d = car.lapDistPct - from.lapDistPct;
  if (d > 0.5) d -= 1;
  else if (d <= -0.5) d += 1;
  return d;
}

/** "+1L" / "−2L" for a car laps up or down on us, "" on the same lap. */
export function lapTag(laps: number): string {
  if (laps === 0) return '';
  return laps > 0 ? `+${laps}L` : `−${-laps}L`;
}

export interface AroundRow {
  car: CarState;
  isUs: boolean;
  /** Seconds to the car on track, + ahead and − behind; null without a lap time. 0 for us. */
  gapS: number | null;
  /** Whole laps the car is up (+) or down (−) on us, beyond where it is on track. */
  laps: number;
}

/**
 * The cars nearest us on track, any class, pit road included: `n` ahead (farthest first), us, then `n` behind
 * (nearest first), as a list reads top to bottom. Empty without a player car.
 */
export function aroundUs(race: RaceState, n = 5): AroundRow[] {
  const hero = race.hero;
  if (!hero) return [];
  const lapTime = referenceLapTime(hero);

  const others = Object.values(race.field ?? {})
    .filter((car) => car.carIdx !== hero.carIdx && onTrack(car))
    .map((car) => {
      const offset = trackOffset(car, hero);
      return {
        car,
        isUs: false,
        offset,
        gapS: lapTime === null ? null : offset * lapTime,
        laps: Math.round(progress(car) - progress(hero) - offset),
      };
    });

  const ahead = others.filter((r) => r.offset > 0).sort((a, b) => a.offset - b.offset).slice(0, n).reverse();
  const behind = others.filter((r) => r.offset <= 0).sort((a, b) => b.offset - a.offset).slice(0, n);
  const strip = ({ offset: _offset, ...row }: (typeof others)[number]): AroundRow => row;

  return [...ahead.map(strip), { car: hero, isUs: true, gapS: 0, laps: 0 }, ...behind.map(strip)];
}

export type StandingsScope = 'class' | 'all';

export interface StandingRow {
  car: CarState;
  isUs: boolean;
  /** Position within the list's scope; 0 when not classified yet. */
  position: number;
  /** To the first car listed: "+1.4", "+1L", "" for the first. */
  gap: string;
  /** To the car above: as `gap`. */
  interval: string;
  fastest: boolean;
}

/** "+1.4" between two cars, or "+1L" when the trailing one is a lap or more down. */
export function gapText(lead: CarState, trail: CarState): string {
  const lapsDown = Math.floor(progress(lead) - progress(trail));
  if (lapsDown >= 1) return `+${lapsDown}L`;
  const seconds = trail.gapToLeader - lead.gapToLeader;
  return Number.isFinite(seconds) ? `+${Math.max(0, seconds).toFixed(1)}` : UNKNOWN;
}

/** Whether the cars in the world are of more than one class. */
export function hasMultipleClasses(race: RaceState): boolean {
  return new Set(Object.values(race.field ?? {}).filter(inWorld).map((car) => car.carClassId)).size > 1;
}

const byCarNumber = (a: CarState, b: CarState) =>
  a.carNumber.localeCompare(b.carNumber, undefined, { numeric: true });

/**
 * The race order: our class (or everything) by class position (or position), cars not classified yet last by number.
 * Without a player car the scope is always everything.
 */
export function standings(race: RaceState, scope: StandingsScope): StandingRow[] {
  const hero = race.hero;
  const byClass = scope === 'class' && hero !== null;
  const posOf = (car: CarState) => (byClass ? car.classPosition : car.position);

  const cars = Object.values(race.field ?? {}).filter((car) => !byClass || car.carClassId === hero!.carClassId);
  const classified = cars.filter((car) => posOf(car) > 0).sort((a, b) => posOf(a) - posOf(b));
  const unclassified = cars.filter((car) => posOf(car) <= 0).sort(byCarNumber);
  const ordered = [...classified, ...unclassified];

  const bests = ordered.map((car) => car.bestLapTime).filter((t) => t > 0);
  const fastest = bests.length > 0 ? Math.min(...bests) : null;
  const first = ordered[0];

  return ordered.map((car, i) => ({
    car,
    isUs: hero !== null && car.carIdx === hero.carIdx,
    position: Math.max(0, posOf(car)),
    gap: i === 0 || posOf(car) <= 0 ? '' : gapText(first, car),
    interval: i === 0 || posOf(car) <= 0 ? '' : gapText(ordered[i - 1], car),
    fastest: fastest !== null && car.bestLapTime === fastest,
  }));
}

/** Every car in trouble across the whole field, in race order. */
export function troubleCars(race: RaceState): CarState[] {
  return Object.values(race.field ?? {})
    .filter((car) => isTrouble(car.status))
    .sort((a, b) => (a.position || Infinity) - (b.position || Infinity));
}

export type DotKind = 'us' | 'trouble' | 'pit' | 'class' | 'other';

export interface StripDot {
  carIdx: number;
  /** 0–1 along the lap, start/finish at 0. */
  x: number;
  kind: DotKind;
}

/** A dot for each car on track, placed by lap position. Trouble outranks the pits, which outrank class. */
export function stripDots(race: RaceState): StripDot[] {
  const hero = race.hero;
  return Object.values(race.field ?? {})
    .filter(onTrack)
    .map((car) => {
      let kind: DotKind = 'class';
      if (hero && car.carIdx === hero.carIdx) kind = 'us';
      else if (isTrouble(car.status)) kind = 'trouble';
      else if (car.status === 'pit' || car.onPitRoad) kind = 'pit';
      else if (hero && car.carClassId !== hero.carClassId) kind = 'other';
      return { carIdx: car.carIdx, x: Math.min(1, Math.max(0, car.lapDistPct)), kind };
    });
}
