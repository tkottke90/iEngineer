import { classNeighbourCars } from '@iracing-engineer/types';
import type {
  CarState,
  FuelAnalysis,
  HeroState,
  RaceState,
  StrategySnapshot,
} from '@iracing-engineer/types';

export const UNKNOWN = '—';

/** As the server's gap model (`apps/server/src/entities/gap-model.ts`): beyond this share of a lap, a pair is lapped. */
const LAPPED_FRACTION = 0.8;
/** A delta this close to zero is neither gaining nor losing. */
const DELTA_DEADBAND = 0.05;
/** At or below this many laps of fuel, Pit in turns red. */
const LOW_FUEL_LAPS = 2;

export type Tone = 'good' | 'bad' | 'neutral';

export interface Neighbour {
  car: CarState;
  /** Seconds between the two cars, or 'lapped'. */
  gap: number | 'lapped';
}

/** The trailing car's lap time the gap is measured against, as the server's gap model picks it. */
function referenceLapTime(trail: CarState): number | null {
  if (trail.lastLapTime > 0) return trail.lastLapTime;
  if (trail.bestLapTime > 0) return trail.bestLapTime;
  return null;
}

/** Seconds between two cars from iRacing's time behind the leader (`CarIdxF2Time`), or 'lapped'. */
export function gapBetween(lead: CarState, trail: CarState): number | 'lapped' {
  const gap = Math.abs(trail.gapToLeader - lead.gapToLeader);
  const lapTime = referenceLapTime(trail);
  if (trail.gapToLeader < 0 || (lapTime !== null && gap > LAPPED_FRACTION * lapTime))
    return 'lapped';
  return gap;
}

/** The cars directly ahead of and behind the player's car in its class. */
export function classNeighbours(race: RaceState): {
  ahead: Neighbour | null;
  behind: Neighbour | null;
} {
  const hero = race.hero;
  const { ahead, behind } = classNeighbourCars(race);

  return {
    ahead: ahead && hero ? { car: ahead, gap: gapBetween(ahead, hero) } : null,
    behind: behind && hero ? { car: behind, gap: gapBetween(hero, behind) } : null,
  };
}

export function formatPosition(position: number | null | undefined): string {
  return position && position > 0 ? `P${position}` : UNKNOWN;
}

/** "−0.31" / "+0.12", with a true minus sign. */
export function formatDelta(delta: number | null): string {
  if (delta === null) return UNKNOWN;
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${Math.abs(delta).toFixed(2)}`;
}

/** Faster than best is good, slower is bad; within the deadband it is neither. */
export function deltaTone(delta: number | null): Tone {
  if (delta === null || Math.abs(delta) <= DELTA_DEADBAND) return 'neutral';
  return delta < 0 ? 'good' : 'bad';
}

export interface PitIn {
  value: string;
  unit: string;
  tone: Tone | null;
}

/** Whole laps until the fuel runs out, FINISH when no stop is needed. */
export function pitIn(strategy: StrategySnapshot | null): PitIn {
  // The pit plan's next stop (Docs/Specs/pit-plan-next-stop.md), so every view shows one number. Laps of fuel stand in
  // only where there is none.
  const next = strategy?.pit.nextStop;
  if (next ? next.noMoreStops : strategy?.pit.recommendation.canFinishWithoutStop)
    return { value: 'FINISH', unit: 'no stop needed', tone: 'good' };
  if (next?.lapsToGo === 0) return { value: 'NOW', unit: 'due', tone: 'bad' };
  const laps = next ? next.lapsToGo : (strategy?.fuel.lapsOfFuel ?? null);
  if (laps === null) return { value: UNKNOWN, unit: 'laps', tone: null };
  const whole = Math.max(0, Math.floor(laps));
  return {
    value: String(whole),
    unit: whole === 1 ? 'lap' : 'laps',
    tone: whole <= LOW_FUEL_LAPS ? 'bad' : null,
  };
}

/** The message where a car without telemetry would show fuel or inputs (Docs/Specs/live-views.md §4). */
export const NO_TELEMETRY = 'No telemetry from this car';

/**
 * Whether the car has car data: only the player car's client streams fuel and inputs. Another car's hero is its field
 * entry with those null.
 */
export function hasTelemetry(hero: HeroState): boolean {
  return hero.fuelLevel !== null || hero.throttle !== null || hero.brake !== null;
}

export function gearLabel(gear: number | null): string {
  if (gear === null) return UNKNOWN;
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return String(gear);
}

/** iRacing's speed is m/s. */
export function kph(metresPerSecond: number | null): number | null {
  return metresPerSecond === null ? null : Math.round(metresPerSecond * 3.6);
}

/** 102.3 → "1:42.3". */
export function formatLapTime(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return UNKNOWN;
  const minutes = Math.floor(seconds / 60);
  const rest = (seconds - minutes * 60).toFixed(1).padStart(4, '0');
  return `${minutes}:${rest}`;
}

/** 2_292_000 → "38:12"; an hour or more → "1:02:03". */
export function formatElapsed(ms: number | null): string {
  if (ms === null || ms < 0) return UNKNOWN;
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export interface StintProgress {
  done: number | null;
  /** Laps this stint plus the laps the fuel allows. */
  total: number | null;
  /** 0–1, for the bar. */
  fraction: number | null;
}

export function stintProgress(hero: HeroState, strategy: StrategySnapshot | null): StintProgress {
  // The pit plan's stint, so the bar agrees with Pit in.
  const next = strategy?.pit.nextStop;
  if (next) {
    const { fromLap, currentLap, pitLap, noMoreStops } = next;
    if (fromLap === null || currentLap === null)
      return { done: hero.lapsSinceLastPit, total: null, fraction: null };
    const run = Math.max(0, currentLap - fromLap);
    const length = pitLap === null || noMoreStops ? null : pitLap - fromLap;
    if (length === null || length <= 0) return { done: run, total: null, fraction: null };
    return { done: run, total: length, fraction: Math.min(1, run / length) };
  }
  const done = hero.lapsSinceLastPit;
  const left = strategy?.fuel.lapsOfFuel ?? null;
  if (done === null || left === null) return { done, total: null, fraction: null };
  const total = done + Math.floor(left);
  return { done, total, fraction: total > 0 ? Math.min(1, done / total) : null };
}

// ---- Fuel detail (Docs/Specs/race-control-fuel-detail.md) ----

/** How full the tank is, 0–1; null without a level or a capacity. */
export function tankFraction(fuel: FuelAnalysis): number | null {
  const { level, tankCapacity: capacity } = fuel;
  if (level === null || capacity === null || capacity <= 0) return null;
  return Math.min(1, Math.max(0, level / capacity));
}

/** "last 3.22": the fuel the last lap used, or null before one. */
export function lastLapPart(fuel: FuelAnalysis): string | null {
  return fuel.perLapLast === null ? null : `last ${fuel.perLapLast.toFixed(2)}`;
}

/** "31.4 of 104 L", "31.4 L" without a capacity, or null without a level. */
export function fuelLevelLine(fuel: FuelAnalysis): string | null {
  if (fuel.level === null) return null;
  const level = fuel.level.toFixed(1);
  return fuel.tankCapacity === null
    ? `${level} L`
    : `${level} of ${Math.round(fuel.tankCapacity)} L`;
}

/** How far to trust the fuel figures: the first rule that applies (the server's confidence, by laps counted). */
export function confidenceLine(fuel: FuelAnalysis): string {
  if (fuel.perLapSource === 'configured') return 'Fuel per lap set for this car and track';
  if (fuel.source === 'estimated') return 'Confidence low · estimated level';
  if (fuel.confidence === 'none') return 'Confidence: none yet';
  const laps = fuel.validLaps;
  return `Confidence ${fuel.confidence} · ${laps} green-flag lap${laps === 1 ? '' : 's'}`;
}

/** 200 → "3:20"; under a minute, 45 → "45 s". Rounded to the second. */
export function formatRepair(seconds: number): string {
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
