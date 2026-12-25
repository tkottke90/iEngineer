// Shots: an OBS scene and an iRacing camera taken together (Docs/Specs/contracts/shots.md).
import type { CarState, RaceState } from './race-state.js';
import type { LinedUp } from './triggers.js';

export const SHOT_NAME_MAX = 40;
export const SHOTS_MAX = 50;
/** Targets iRacing picks the car for itself; the camera follows whatever it chooses. */
export const FOLLOW_TARGETS = ['exciting', 'incident'] as const;
export const SHOT_ROLES = ['us', 'ahead', 'behind', 'leader', ...FOLLOW_TARGETS] as const;

export type ShotRole = (typeof SHOT_ROLES)[number];
export type FollowTarget = (typeof FOLLOW_TARGETS)[number];
/** A role is resolved when the shot is taken; a number holds while it is in the session. */
export type ShotCar = { role: ShotRole } | { number: string };

export interface ShotObs {
  scene: string;
  transition?: string;
  durationMs?: number;
}

export interface ShotCamera {
  /** By name: iRacing's group numbers differ between sessions. */
  groupName: string;
  car: ShotCar;
}

/** At least one side is set; a null side is left as it is. */
export interface ShotContent {
  obs: ShotObs | null;
  camera: ShotCamera | null;
}

export interface SavedShot {
  id: number;
  name: string;
  content: ShotContent;
}

export interface ShotComputers {
  obs: string | null;
  camera: string | null;
}

export interface ShotsView {
  saved: SavedShot[];
  /** Set while the saved shots could not be read. */
  savedError: string | null;
  computers: ShotComputers;
  /** When what was chosen last changed (ms); null before anything is known. */
  since: number | null;
  canGoBack: boolean;
  /** A shot a trigger put in Next; absent or null when there is none. */
  linedUp?: LinedUp | null;
}

export interface ShotSide {
  ok: boolean;
  reason: string | null;
}

/** How each side ended; null where the shot left that side alone. */
export interface TakeResult {
  obs: ShotSide | null;
  camera: ShotSide | null;
}

export interface ShotReply {
  ok: boolean;
  reason: string | null;
}

const text = (v: unknown, max = 1024): v is string =>
  typeof v === 'string' && v !== '' && v.length <= max;

function parseObs(v: unknown): ShotObs | null {
  const o = v as Partial<ShotObs> | null;
  if (!o || typeof o !== 'object' || !text(o.scene)) return null;
  if (o.transition !== undefined && !text(o.transition)) return null;
  if (o.durationMs !== undefined && !Number.isInteger(o.durationMs)) return null;
  return {
    scene: o.scene,
    ...(o.transition !== undefined ? { transition: o.transition } : {}),
    ...(o.durationMs !== undefined ? { durationMs: o.durationMs } : {}),
  };
}

function parseCar(v: unknown): ShotCar | null {
  const c = v as { role?: unknown; number?: unknown } | null;
  if (!c || typeof c !== 'object') return null;
  if (SHOT_ROLES.includes(c.role as ShotRole)) return { role: c.role as ShotRole };
  return typeof c.number === 'string' && /^\d{1,3}$/.test(c.number) ? { number: c.number } : null;
}

function parseCamera(v: unknown): ShotCamera | null {
  const c = v as Partial<ShotCamera> | null;
  if (!c || typeof c !== 'object' || !text(c.groupName)) return null;
  const car = parseCar(c.car);
  return car ? { groupName: c.groupName, car } : null;
}

/** A shot from the browser or the database with only the contract's fields, or null. */
export function parseShotContent(v: unknown): ShotContent | null {
  const s = v as Partial<ShotContent> | null;
  if (!s || typeof s !== 'object') return null;
  const obs = s.obs == null ? null : parseObs(s.obs);
  const camera = s.camera == null ? null : parseCamera(s.camera);
  // A side that is present but unreadable spoils the shot, rather than being dropped from it.
  if ((s.obs != null && !obs) || (s.camera != null && !camera)) return null;
  return obs || camera ? { obs, camera } : null;
}

type Field = Pick<RaceState, 'hero' | 'field'>;

/** The cars directly ahead of and behind the viewed car in its class. */
export function classNeighbourCars(race: Field): {
  ahead: CarState | null;
  behind: CarState | null;
} {
  const hero = race.hero;
  if (!hero || hero.classPosition <= 0) return { ahead: null, behind: null };
  const rivals = Object.values(race.field ?? {}).filter(
    (car) => car.carClassId === hero.carClassId && car.carIdx !== hero.carIdx,
  );
  return {
    ahead: rivals.find((car) => car.classPosition === hero.classPosition - 1) ?? null,
    behind: rivals.find((car) => car.classPosition === hero.classPosition + 1) ?? null,
  };
}

/** The viewed car's class leader; the overall leader when there is no viewed car. */
export function classLeader(race: Field): CarState | null {
  const hero = race.hero;
  const field = Object.values(race.field ?? {});
  const leader = hero
    ? field.find((c) => c.carClassId === hero.carClassId && c.classPosition === 1)
    : field.find((c) => c.position === 1);
  return leader ?? null;
}

const MISSING: Record<Exclude<ShotRole, FollowTarget>, string> = {
  us: 'The car you are viewing is not known',
  ahead: 'No car ahead in class',
  behind: 'No car behind in class',
  leader: 'The class leader is not known',
};

/** The car number a shot means right now, or why there is none. `numbers` are the session's cars. */
export function resolveShotCar(
  car: ShotCar,
  race: Field,
  numbers: ReadonlySet<string>,
): { carNumber: string } | { follow: FollowTarget } | { reason: string } {
  if ('number' in car) {
    return numbers.has(car.number)
      ? { carNumber: car.number }
      : { reason: `Car #${car.number} is not in this session` };
  }
  if (car.role === 'exciting' || car.role === 'incident') return { follow: car.role };
  const hero = race.hero;
  const found: CarState | null =
    car.role === 'us'
      ? hero && (race.field[hero.carIdx] ?? hero)
      : car.role === 'leader'
        ? classLeader(race)
        : classNeighbourCars(race)[car.role];
  if (!found || !numbers.has(found.carNumber)) return { reason: MISSING[car.role] };
  return { carNumber: found.carNumber };
}
