import type {
  CarState,
  FuelAnalysis,
  FuelSettings,
  HeldRepairView,
  PitRecommendation,
  PitStopRecord,
  RaceState,
  ServiceState,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { formatRepair, UNKNOWN } from './driver-view.utils';

export { formatRepair };
import { referenceLapTime, trackOffset } from './spotter-view.utils';

// ---- Pit loss (Docs/Specs/race-control-pit-plan.md §2) ----

export interface MeasuredLoss {
  seconds: number;
  /** The lap of the stop it was measured at (the in-lap). */
  lap: number;
}

/** What a stop cost at our last one: in-lap + out-lap − 2 × the average lap. Null when anything is missing. */
export function measurePitLoss(strategy: StrategySnapshot | null): MeasuredLoss | null {
  const average = strategy?.lapStats.average ?? null;
  if (!strategy || average === null || average <= 0) return null;

  const inLap = [...strategy.laps].reverse().find((l) => l.exclusions.includes('in_lap'));
  if (!inLap) return null;
  const outLap = strategy.laps.find(
    (l) => l.lap === inLap.lap + 1 && l.exclusions.includes('out_lap'),
  );
  if (!outLap || inLap.lapTime === null || outLap.lapTime === null) return null;

  const seconds = inLap.lapTime + outLap.lapTime - 2 * average;
  return seconds > 0 ? { seconds, lap: inLap.lap } : null;
}

/** Kept per track in this browser: strategy carries only the last 20 laps, so a measurement outlives them here. */
export interface StoredLoss {
  measured: number | null;
  measuredLap: number | null;
  manual: number | null;
}

export const NO_STORED_LOSS: StoredLoss = { measured: null, measuredLap: null, manual: null };

export const pitLossKey = (track: string) => `iengineer.pit-loss.${track}`;

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

/** localStorage, or nothing when the browser refuses it (private windows, blocked storage). */
export function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const numberOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export function readStoredLoss(
  track: string,
  storage: KeyValueStore | null = browserStorage(),
): StoredLoss {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(pitLossKey(track)) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return NO_STORED_LOSS;
    const r = raw as Record<string, unknown>;
    return {
      measured: numberOrNull(r.measured),
      measuredLap: numberOrNull(r.measuredLap),
      manual: numberOrNull(r.manual),
    };
  } catch {
    return NO_STORED_LOSS;
  }
}

export function writeStoredLoss(
  track: string,
  value: StoredLoss,
  storage: KeyValueStore | null = browserStorage(),
): void {
  try {
    storage?.setItem(pitLossKey(track), JSON.stringify(value));
  } catch {
    // Not remembered; the value still applies on this page.
  }
}

export type LossSource = 'manual' | 'measured' | 'stored';

export interface PitLoss {
  seconds: number;
  source: LossSource;
  /** The stop it was measured at; null when set by hand. */
  lap: number | null;
}

/** The loss to use: set by hand, else measured now, else the measurement this browser kept. */
export function resolvePitLoss(measured: MeasuredLoss | null, stored: StoredLoss): PitLoss | null {
  if (stored.manual !== null && stored.manual > 0)
    return { seconds: stored.manual, source: 'manual', lap: null };
  if (measured) return { seconds: measured.seconds, source: 'measured', lap: measured.lap };
  if (stored.measured !== null && stored.measured > 0)
    return { seconds: stored.measured, source: 'stored', lap: stored.measuredLap };
  return null;
}

/** "Loss 54.2 s · measured lap 18" / "Loss 50 s · set by hand". */
export function lossLine(loss: PitLoss): string {
  const where =
    loss.source === 'manual'
      ? 'set by hand'
      : `measured${loss.lap === null ? '' : ` lap ${loss.lap}`}`;
  return `Loss ${loss.seconds.toFixed(1)} s · ${where}`;
}

// ---- Rejoin ----

export interface RejoinNeighbour {
  car: CarState;
  /** Seconds to the car on track from where we would rejoin: + ahead, − behind; null without a lap time. */
  gapS: number | null;
}

export interface Rejoin {
  classPosition: number;
  /** Positive: places lost. Null when our current class position is unknown. */
  placesLost: number | null;
  ahead: RejoinNeighbour | null;
  behind: RejoinNeighbour | null;
}

const competing = (car: CarState) => car.status !== 'out' && car.status !== 'towing';

/**
 * Where we would come out if we pitted now: our class position with the loss added to our time behind the leader,
 * and the cars on track around the point we would rejoin at. Assumes nobody else stops meanwhile.
 */
export function pitRejoin(race: RaceState, lossSeconds: number): Rejoin | null {
  const hero = race.hero;
  if (!hero) return null;
  const field = Object.values(race.field ?? {}).filter((car) => car.carIdx !== hero.carIdx);

  const after = hero.gapToLeader + lossSeconds;
  const classAhead = field.filter(
    (car) =>
      competing(car) &&
      car.carClassId === hero.carClassId &&
      car.classPosition > 0 &&
      car.gapToLeader < after,
  );
  const classPosition = 1 + classAhead.length;
  const placesLost = hero.classPosition > 0 ? classPosition - hero.classPosition : null;

  const lapTime = referenceLapTime(hero);
  if (lapTime === null) return { classPosition, placesLost, ahead: null, behind: null };

  const rejoinPct = (((hero.lapDistPct - lossSeconds / lapTime) % 1) + 1) % 1;
  const point = { lapDistPct: rejoinPct };
  const onTrack = field
    .filter((car) => competing(car) && !car.onPitRoad)
    .map((car) => ({ car, offset: trackOffset(car, point) }));

  const nearestAhead = onTrack.filter((c) => c.offset > 0).sort((a, b) => a.offset - b.offset)[0];
  const nearestBehind = onTrack.filter((c) => c.offset <= 0).sort((a, b) => b.offset - a.offset)[0];
  const neighbour = (c: (typeof onTrack)[number] | undefined): RejoinNeighbour | null =>
    c ? { car: c.car, gapS: c.offset * lapTime } : null;

  return {
    classPosition,
    placesLost,
    ahead: neighbour(nearestAhead),
    behind: neighbour(nearestBehind),
  };
}

// ---- Stop plan text (§1) ----

export type PlanTone = 'good' | 'warn' | 'bad' | 'neutral';

export function finishLine(rec: PitRecommendation): { text: string; tone: PlanTone } {
  const margin =
    rec.marginLaps === null
      ? ''
      : ` · ${rec.marginLaps >= 0 ? '+' : '−'}${Math.abs(rec.marginLaps).toFixed(1)} laps`;
  if (rec.needsAdditionalStops) return { text: 'More than one stop needed', tone: 'bad' };
  if (rec.canFinishWithoutStop === true) return { text: `Can finish${margin}`, tone: 'good' };
  if (rec.canFinishWithoutStop === false)
    return { text: `Can't finish without a stop${margin}`, tone: 'warn' };
  return { text: `Finish: ${UNKNOWN}`, tone: 'neutral' };
}

/** Whether the pit menu is known at all: without in-car data every part of it is null. */
export function menuKnown(service: ServiceState): boolean {
  return Object.values(service).some((v) => v !== null);
}

// ---- The estimate without in-car fuel (Docs/Specs/pit-plan-fuel-estimate.md) ----

/** "Estimated: full tank at the stop on lap 172 · 9 laps × 2.40 L/lap (set)", or null when the level is measured. */
export function estimateLine(fuel: FuelAnalysis): string | null {
  const { anchor, perLapAverage: perLap, level } = fuel;
  if (fuel.source !== 'estimated' || !anchor || perLap === null || level === null) return null;
  const full = anchor.litres === fuel.tankCapacity;
  const from =
    anchor.kind === 'reading'
      ? `${anchor.litres.toFixed(1)} L read on lap ${anchor.lap}`
      : anchor.kind === 'stop'
        ? `${full ? 'full tank' : `${anchor.litres.toFixed(1)} L`} at the stop on lap ${anchor.lap}`
        : 'full tank at the start';
  const laps = Math.round((anchor.litres - level) / perLap);
  const per = `${perLap.toFixed(2)} L/lap (${fuel.perLapSource === 'configured' ? 'set' : 'measured'})`;
  return `Estimated: ${from} · ${laps} lap${laps === 1 ? '' : 's'} × ${per}`;
}

/** "2.40 L/lap · stops fill the tank", or null when nothing is set. */
export function settingsLine(settings: FuelSettings | null): string | null {
  if (!settings || (settings.fuelPerLap === null && settings.stopFill === null)) return null;
  const perLap =
    settings.fuelPerLap === null
      ? 'fuel per lap not set'
      : `${settings.fuelPerLap.toFixed(2)} L/lap`;
  const fill =
    settings.stopFill === null
      ? 'stops fill the tank'
      : `stops leave ${settings.stopFill.toFixed(1)} L`;
  return `${perLap} · ${fill}`;
}

/** "Menu: 20.0 L · 4 tyres · fast repair". */
export function menuLine(service: ServiceState): string {
  const fuel = service.pitSvFuel === null ? UNKNOWN : `${service.pitSvFuel.toFixed(1)} L`;
  const parts = [`Menu: ${fuel}`];
  const tyres = tyreCorners(service.tiresRequested);
  if (tyres !== null) parts.push(tyres);
  if (service.fastRepair) parts.push('fast repair');
  return parts.join(' · ');
}

// ---- The plan's workings (Docs/Specs/race-control-pit-plan-workings.md) ----

const CORNERS = [
  ['lf', 'LF'],
  ['rf', 'RF'],
  ['lr', 'LR'],
  ['rr', 'RR'],
] as const;

/** The tyres the pit menu asks for, by corner: "LF RF LR RR", "LF LR", "no tyres"; null when unknown. */
export function tyreCorners(tires: ServiceState['tiresRequested']): string | null {
  if (tires === null) return null;
  const asked = CORNERS.filter(([key]) => tires[key]).map(([, label]) => label);
  return asked.length === 0 ? 'no tyres' : asked.join(' ');
}

/**
 * "Repairs: 3:20 · +35 s optional", "Repairs: none" for a reported 0, "Repairs: not known" when the game is not reporting
 * them. While the driver is out of the car the held repair time, counted down from the last reading, stands in:
 * "Repairs: ~3:20 · +35 s optional (estimated, last seen 2:10 ago)" (Docs/Specs/hold-repair-time.md §2). `computedAt` is
 * the snapshot's clock, so the age needs none of the browser's.
 */
export function repairLine(
  service: ServiceState,
  held: HeldRepairView | null = null,
  computedAt: number | null = null,
): string {
  if (held) {
    const seen =
      computedAt === null ? null : formatRepair(Math.max(0, computedAt - held.seenAt) / 1000);
    const required = Math.round(held.leftS) > 0;
    const optional = Math.round(held.optLeftS) > 0;
    if (!required && !optional)
      return `Repairs: should be done${seen === null ? '' : ` (last seen ${seen} ago)`}`;
    const head = required ? `~${formatRepair(held.leftS)}` : 'required done';
    const tail = optional ? ` · +${formatRepair(held.optLeftS)} optional` : '';
    return `Repairs: ${head}${tail} (estimated${seen === null ? '' : `, last seen ${seen} ago`})`;
  }
  const required = service.repairLeft;
  const optional = service.optRepairLeft;
  if (required === null && optional === null) return 'Repairs: not known';
  const line = `Repairs: ${required !== null && required > 0 ? formatRepair(required) : 'none'}`;
  return optional !== null && optional > 0 ? `${line} · +${formatRepair(optional)} optional` : line;
}

/** What the recommendation assumed, as the server words it, and what it is missing. */
export function workingsOf(rec: PitRecommendation): { items: string[]; missing: string[] } {
  return { items: rec.assumptions, missing: rec.missing.map((m) => `Missing: ${m}`) };
}

/** A pit menu that would not carry out the plan: fuel fill off, or less fuel than suggested. */
export function menuCheck(strategy: StrategySnapshot): string | null {
  const { recommendation: rec, service } = strategy.pit;
  const stopNeeded = rec.canFinishWithoutStop === false || rec.needsAdditionalStops;
  if (stopNeeded && service.fuelFill === false) return 'Fuel fill off';
  if (
    rec.suggestedAdd !== null &&
    service.pitSvFuel !== null &&
    service.pitSvFuel < rec.suggestedAdd - 0.5
  ) {
    return `${(rec.suggestedAdd - service.pitSvFuel).toFixed(1)} L short`;
  }
  return null;
}

/** "Lap 18 · 54.2 s on pit road · +62.0 L". */
export function lastStopLine(stop: PitStopRecord | null): string | null {
  if (!stop) return null;
  const fuel = stop.fuelAdded === null ? '' : ` · +${stop.fuelAdded.toFixed(1)} L`;
  return `Lap ${stop.lap} · ${stop.durationS.toFixed(1)} s on pit road${fuel}`;
}
