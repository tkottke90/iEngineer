import {
  SessionFlags,
  type CarStatus,
  type Condition,
  type SessionPhase,
} from '@iracing-engineer/types';

/** What the rules watch, as last reported. Null where nothing reports it. */
export interface Observation {
  car: { onPitRoad: boolean; trackSurface: number; status: CarStatus } | null;
  /** Required repair time left, from the driver's own client. */
  repairSeconds: number | null;
  flags: number | null;
  phase: SessionPhase | null;
  precipitation: number | null;
  declaredWet: boolean | null;
}

const NOT_IN_WORLD = -1;
const IN_PIT_STALL = 1;
/** How long a change must hold, either way, before it counts. */
const HOLD_MS: Partial<Record<Condition['type'], number>> = {
  pit_enter: 1_000,
  // Shorter than the pit road edges: a stop can be a few seconds, and the cameras should arrive during it.
  stall_enter: 500,
  stall_leave: 500,
  pit_leave: 1_000,
  caution: 1_000,
  green: 1_000,
  white: 1_000,
  checkered: 1_000,
  rain_start: 30_000,
  rain_stop: 30_000,
  wet: 30_000,
  dry: 30_000,
};

export const conditionKey = (c: Condition): string =>
  c.type === 'repairs' ? `repairs:${c.seconds}` : c.type;

/** True or false for a condition now, or null when it cannot be told. */
function holds(condition: Condition, o: Observation): boolean | null {
  const car = o.car;
  const flag = (bit: number) => (o.flags === null ? null : (o.flags & bit) !== 0);
  switch (condition.type) {
    // A towed car arrives on pit road without driving there; forgetting it here keeps that from reading as an entry.
    case 'pit_enter':
      return !car || car.status === 'towing' || car.trackSurface === NOT_IN_WORLD
        ? null
        : car.onPitRoad;
    case 'stall_enter':
      return !car || car.status === 'towing' || car.trackSurface === NOT_IN_WORLD
        ? null
        : car.trackSurface === IN_PIT_STALL;
    case 'stall_leave':
      return !car || car.trackSurface === NOT_IN_WORLD ? null : car.trackSurface !== IN_PIT_STALL;
    case 'pit_leave':
      return !car || car.trackSurface === NOT_IN_WORLD ? null : !car.onPitRoad;
    case 'tow':
      return car ? car.status === 'towing' : null;
    case 'repairs':
      return car
        ? car.onPitRoad && o.repairSeconds !== null && o.repairSeconds > condition.seconds
        : null;
    case 'caution':
      return o.phase === null ? null : o.phase === 'Caution';
    // Only the return from a caution: the start of a race is not one.
    case 'green':
      return o.phase === 'Caution' ? false : o.phase === 'Racing' ? true : null;
    case 'white':
      return flag(SessionFlags.white);
    case 'checkered':
      return flag(SessionFlags.checkered);
    case 'rain_start':
      return o.precipitation === null ? null : o.precipitation > 0;
    case 'rain_stop':
      return o.precipitation === null ? null : o.precipitation <= 0;
    case 'wet':
      return o.declaredWet;
    case 'dry':
      return o.declaredWet === null ? null : !o.declaredWet;
  }
}

/** Nothing is reporting what the condition watches, so its rule can never fire. */
export function hasNoData(condition: Condition, o: Observation | null): boolean {
  if (!o) return true;
  switch (condition.type) {
    case 'pit_enter':
    case 'stall_enter':
    case 'stall_leave':
    case 'pit_leave':
    case 'tow':
      return !o.car;
    case 'repairs':
      return o.repairSeconds === null;
    case 'caution':
    case 'green':
      return o.phase === null;
    case 'white':
    case 'checkered':
      return o.flags === null;
    case 'rain_start':
    case 'rain_stop':
      return o.precipitation === null;
    case 'wet':
    case 'dry':
      return o.declaredWet === null;
  }
}

interface Watch {
  value: boolean | null;
  /** When the other value was first seen. */
  since: number | null;
  /** Repairs fire once per stop. */
  spent: boolean;
}

/**
 * Turns observations into the moments conditions become true (Docs/Specs/broadcast-triggers.md). What is already true
 * when a condition is first watched, or after it could not be told, never fires.
 */
export class TriggerDetector {
  private readonly watches = new Map<string, Watch>();

  /** The keys of the conditions that just became true. */
  update(conditions: readonly Condition[], o: Observation | null, now: number): string[] {
    const fired: string[] = [];
    const seen = new Map(conditions.map((c) => [conditionKey(c), c]));
    for (const [key, condition] of seen) {
      const watch = this.watches.get(key) ?? { value: null, since: null, spent: false };
      this.watches.set(key, watch);
      const value = o ? holds(condition, o) : null;
      if (condition.type === 'repairs' && o?.car && !o.car.onPitRoad) watch.spent = false;

      if (value === null || watch.value === null) {
        watch.value = value;
        watch.since = null;
        if (value && condition.type === 'repairs') watch.spent = true;
        continue;
      }
      if (value === watch.value) {
        watch.since = null;
        continue;
      }
      watch.since ??= now;
      if (now - watch.since < (HOLD_MS[condition.type] ?? 0)) continue;
      watch.value = value;
      watch.since = null;
      if (!value || watch.spent) continue;
      if (condition.type === 'repairs') watch.spent = true;
      fired.push(key);
    }
    for (const key of this.watches.keys()) if (!seen.has(key)) this.watches.delete(key);
    return fired;
  }
}
