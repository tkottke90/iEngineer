import type { CarState, CarStatus, HeroState, RaceEvent, RaceState } from '@iracing-engineer/types';
import { formatElapsed, formatLapTime, formatRepair, UNKNOWN } from './driver-view.utils';

const TROUBLE: ReadonlySet<CarStatus> = new Set(['off_track', 'stopped', 'slow', 'towing']);

export function isTrouble(status: CarStatus | undefined): boolean {
  return status !== undefined && TROUBLE.has(status);
}

export const STATUS_LABEL: Record<CarStatus, string> = {
  racing: '',
  pit: 'PIT',
  out: 'OUT',
  off_track: 'OFF',
  stopped: 'STP',
  slow: 'SLW',
  towing: 'TOW',
};

export type StatusTone = 'trouble' | 'pit' | 'muted';

export const STATUS_TONE_CLASS: Record<StatusTone, string> = {
  trouble: 'text-danger-500',
  pit: 'text-warning-500',
  muted: 'text-text-muted',
};

/** How a status reads in a list: trouble in red, the pits in amber, the rest muted. */
export function statusTone(status: CarStatus): StatusTone {
  if (isTrouble(status)) return 'trouble';
  return status === 'pit' ? 'pit' : 'muted';
}

/** Signed seconds to one decimal ("+12.2", "−2.0"), or a dash when unknown. */
export function formatSigned(seconds: number | null): string {
  if (seconds === null) return UNKNOWN;
  return `${seconds >= 0 ? '+' : '−'}${Math.abs(seconds).toFixed(1)}`;
}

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
export const progress = (car: CarState) => car.lapCompleted + car.lapDistPct;

/** On-track distance from `from` to `car` in laps, wrapped into (−0.5, 0.5]: positive is ahead. */
export function trackOffset(
  car: Pick<CarState, 'lapDistPct'>,
  from: Pick<CarState, 'lapDistPct'>,
): number {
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

/** An Around us row as shown: plain values only, so an unchanged row can skip a push. */
export interface AroundView {
  carIdx: number;
  /** "P4" by class position, or by overall position for another class's car; "P—" while unknown. */
  position: string;
  positionLabel: string;
  otherClass: boolean;
  carNumber: string;
  /** "Us" on our row. */
  name: string;
  /** "" on our row. */
  gap: string;
  lapTag: string;
  status: string;
  statusTone: StatusTone;
  isUs: boolean;
}

export function aroundView(row: AroundRow, hero: HeroState | null): AroundView {
  const { car } = row;
  const otherClass = hero !== null && car.carClassId !== hero.carClassId;
  return {
    carIdx: car.carIdx,
    position: `P${(otherClass ? car.position : car.classPosition) || UNKNOWN}`,
    positionLabel: otherClass ? 'Other class, overall position' : 'Class position',
    otherClass,
    carNumber: car.carNumber,
    name: row.isUs ? 'Us' : car.driverName,
    gap: row.isUs ? '' : formatSigned(row.gapS),
    lapTag: lapTag(row.laps),
    status: STATUS_LABEL[car.status] ?? '',
    statusTone: statusTone(car.status),
    isUs: row.isUs,
  };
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

  const ahead = others
    .filter((r) => r.offset > 0)
    .sort((a, b) => a.offset - b.offset)
    .slice(0, n)
    .reverse();
  const behind = others
    .filter((r) => r.offset <= 0)
    .sort((a, b) => b.offset - a.offset)
    .slice(0, n);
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

/** A Standings row as shown: plain values only, so an unchanged row can skip a push. */
export interface StandingView {
  carIdx: number;
  /** "P2", or a dash while not classified. */
  position: string;
  carNumber: string;
  driver: string;
  gap: string;
  interval: string;
  last: string;
  best: string;
  pits: number;
  status: string;
  statusTone: StatusTone;
  isUs: boolean;
  trouble: boolean;
  fastest: boolean;
}

export function standingView(row: StandingRow): StandingView {
  const { car } = row;
  return {
    carIdx: car.carIdx,
    position: row.position > 0 ? `P${row.position}` : UNKNOWN,
    carNumber: car.carNumber,
    driver: car.driverName,
    gap: row.gap,
    interval: row.interval,
    last: formatLapTime(car.lastLapTime),
    best: formatLapTime(car.bestLapTime),
    pits: car.pitStops,
    status: STATUS_LABEL[car.status] ?? '',
    statusTone: statusTone(car.status),
    isUs: row.isUs,
    trouble: isTrouble(car.status),
    fastest: row.fastest,
  };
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
  return (
    new Set(
      Object.values(race.field ?? {})
        .filter(inWorld)
        .map((car) => car.carClassId),
    ).size > 1
  );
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

  const cars = Object.values(race.field ?? {}).filter(
    (car) => !byClass || car.carClassId === hero!.carClassId,
  );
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

/**
 * The scroll position that centres `row` in `list`, kept within the list's range. Set on the list itself: unlike
 * `scrollIntoView`, it never scrolls the page.
 */
export function rowScrollTop(
  list: { clientHeight: number; scrollHeight: number },
  row: { offsetTop: number; offsetHeight: number },
): number {
  const max = Math.max(0, list.scrollHeight - list.clientHeight);
  const centred = row.offsetTop + row.offsetHeight / 2 - list.clientHeight / 2;
  return Math.round(Math.min(max, Math.max(0, centred)));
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
  /** `x` as a CSS left, to 0.1% (about a pixel), so a car that has barely moved keeps its value. */
  left: string;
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
      const x = Math.min(1, Math.max(0, car.lapDistPct));
      return { carIdx: car.carIdx, x, left: `${Math.round(x * 1000) / 10}%`, kind };
    });
}

// ---- The event feed (Docs/Specs/race-control-event-feed.md) ----

export type EventChip = 'trouble' | 'pits' | 'positions' | 'battles' | 'ours' | 'laps';

export const CHIPS: ReadonlyArray<{ id: EventChip; label: string; on: boolean }> = [
  { id: 'trouble', label: 'Trouble & flags', on: true },
  { id: 'pits', label: 'Pits', on: true },
  { id: 'positions', label: 'Positions', on: true },
  { id: 'battles', label: 'Battles', on: true },
  { id: 'ours', label: 'Our car', on: false },
  { id: 'laps', label: 'Laps', on: false },
];

export const DEFAULT_CHIPS: ReadonlySet<EventChip> = new Set(
  CHIPS.filter((c) => c.on).map((c) => c.id),
);

const OUR_CAR_TYPES = new Set([
  'hero:fuel_critical',
  'hero:blue_flag',
  'hero:blue_flag_cleared',
  'hero:pit_window_open',
  'hero:pace_degradation',
  'hero:pit_limiter_active',
]);

/** The chip an event belongs to; null for internal events the feed never shows. */
export function chipOf(type: string): EventChip | null {
  // A spotter's clear is a team record, so it is on by default, with the trouble it answers.
  if (type.endsWith(':status_change') || type === 'hero:incident') return 'trouble';
  if (type === 'hero:repair_cleared') return 'trouble';
  if (type.startsWith('session:')) return 'trouble';
  if (type.endsWith(':pit_entry') || type.endsWith(':pit_exit')) return 'pits';
  if (type.endsWith(':position_change')) return 'positions';
  if (type.startsWith('gap:')) return 'battles';
  if (OUR_CAR_TYPES.has(type)) return 'ours';
  if (type === 'hero:lap_complete') return 'laps';
  return null;
}

const numberOr = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** The cars an event is about: `carIdx`, or a battle's `leadCarIdx` and `trailCarIdx`. */
export function eventCarIdxs(event: RaceEvent): number[] {
  const p = event.payload;
  return [numberOr(p.carIdx), numberOr(p.leadCarIdx), numberOr(p.trailCarIdx)].filter(
    (i): i is number => i !== null,
  );
}

/** A status change into or out of trouble. */
export function isTroubleEvent(event: RaceEvent): boolean {
  if (!event.type.endsWith(':status_change')) return false;
  return isTrouble(event.payload.from as CarStatus) || isTrouble(event.payload.to as CarStatus);
}

/**
 * The events the chips allow, narrowed to our class in Class scope: other classes' competitor and battle events hide;
 * session events, our car's and trouble anywhere always show.
 */
export function visibleEvents(
  events: RaceEvent[],
  {
    chips,
    scope,
    race,
  }: { chips: ReadonlySet<EventChip>; scope: StandingsScope; race: RaceState | null },
): RaceEvent[] {
  const hero = race?.hero ?? null;
  return events.filter((event) => {
    const chip = chipOf(event.type);
    if (chip === null || !chips.has(chip)) return false;
    if (scope === 'all' || !hero || !race) return true;
    if (!event.type.startsWith('competitor:') && !event.type.startsWith('gap:')) return true;
    if (isTroubleEvent(event)) return true;
    return eventCarIdxs(event).some((idx) => race.field?.[idx]?.carClassId === hero.carClassId);
  });
}

export type EventTone = 'trouble' | 'pit' | 'us' | 'neutral';

export interface DescribedEvent {
  text: string;
  tone: EventTone;
}

const INTO_TROUBLE: Partial<Record<CarStatus, string>> = {
  stopped: 'stopped',
  off_track: 'went off track',
  slow: 'is slow',
  towing: 'is being towed',
};

const OUT_OF_TROUBLE: Partial<Record<CarStatus, string>> = {
  racing: 'is moving again',
  pit: 'is in the pits',
  out: 'is out',
};

const SIMPLE: Record<string, DescribedEvent> = {
  'session:flag_yellow': { text: 'Yellow flag', tone: 'pit' },
  'session:flag_green': { text: 'Green flag', tone: 'neutral' },
  'session:flag_checkered': { text: 'Checkered flag', tone: 'neutral' },
  'session:safety_car_deployed': { text: 'Safety car out', tone: 'pit' },
  'session:safety_car_cleared': { text: 'Safety car in', tone: 'neutral' },
  'hero:incident': { text: 'Incident', tone: 'trouble' },
  'hero:fuel_critical': { text: 'Fuel critical', tone: 'us' },
  'hero:blue_flag': { text: 'Blue flag', tone: 'us' },
  'hero:blue_flag_cleared': { text: 'Blue flag cleared', tone: 'us' },
  'hero:pit_window_open': { text: 'Pit window open', tone: 'us' },
  'hero:pace_degradation': { text: 'Pace dropping', tone: 'us' },
  'hero:pit_limiter_active': { text: 'Pit limiter on', tone: 'us' },
};

/** The sentence and colour for one event, naming cars from the race state. */
export function describeEvent(event: RaceEvent, race: RaceState | null): DescribedEvent {
  const hero = race?.hero ?? null;
  const p = event.payload;
  const name = (idx: number | null): string => {
    if (idx === null) return 'A car';
    if (hero && idx === hero.carIdx) return 'Us';
    const car = race?.field?.[idx];
    return car ? `#${car.carNumber} ${car.driverName}` : `Car ${idx}`;
  };
  const car = name(numberOr(p.carIdx));
  const isUs = event.type.startsWith('hero:');

  if (SIMPLE[event.type]) return SIMPLE[event.type];

  if (event.type === 'hero:repair_cleared') {
    const left = (numberOr(p.clearedS) ?? 0) + (numberOr(p.optClearedS) ?? 0);
    const who = typeof p.name === 'string' && p.name ? p.name : 'Someone';
    return {
      text: `${who} cleared the repair time (about ${formatRepair(left)} left)`,
      tone: 'us',
    };
  }

  if (event.type.endsWith(':status_change')) {
    const to = p.to as CarStatus;
    if (isTrouble(to)) return { text: `${car} ${INTO_TROUBLE[to]}`, tone: 'trouble' };
    return { text: `${car} ${OUT_OF_TROUBLE[to] ?? 'is racing'}`, tone: 'neutral' };
  }
  if (event.type.endsWith(':pit_entry')) return { text: `${car} pits`, tone: 'pit' };
  if (event.type.endsWith(':pit_exit')) return { text: `${car} leaves the pits`, tone: 'pit' };
  if (event.type.endsWith(':position_change')) {
    const from = numberOr(p.from);
    const to = numberOr(p.to);
    const direction = from !== null && to !== null && to > from ? 'down to' : 'up to';
    return { text: `${car} ${direction} P${to ?? UNKNOWN}`, tone: isUs ? 'us' : 'neutral' };
  }

  if (event.type.startsWith('gap:')) {
    const lead = name(numberOr(p.leadCarIdx));
    const trail = name(numberOr(p.trailCarIdx));
    const gap = numberOr(p.gapSeconds);
    const gapText = gap === null ? '' : ` · ${gap.toFixed(1)}s`;
    switch (event.type) {
      case 'gap:closing': {
        const laps = numberOr(p.lapsToContact);
        return {
          text: `${trail} closing on ${lead}${gapText}${laps === null ? '' : `, ~${Math.round(laps)} laps`}`,
          tone: 'neutral',
        };
      }
      case 'gap:battle':
        return { text: `${trail} and ${lead} battling${gapText}`, tone: 'neutral' };
      case 'gap:resolved':
        return { text: `${trail} and ${lead}: battle over`, tone: 'neutral' };
      case 'gap:pulling_away':
        return { text: `${lead} pulling away from ${trail}`, tone: 'neutral' };
    }
  }

  if (event.type === 'session:phase_change')
    return { text: `Session: ${String(p.to ?? UNKNOWN)}`, tone: 'neutral' };
  if (event.type === 'hero:lap_complete')
    return { text: `Lap ${event.lapNumber ?? UNKNOWN} complete`, tone: 'us' };

  return { text: event.type, tone: 'neutral' };
}

/** "L21 · 38:12": the lap and the session time; a dash for either when unknown. */
export function formatEventTime(event: RaceEvent): string {
  const lap = event.lapNumber === null ? UNKNOWN : `L${event.lapNumber}`;
  const time = event.sessionTime === null ? UNKNOWN : formatElapsed(event.sessionTime * 1000);
  return `${lap} · ${time}`;
}
