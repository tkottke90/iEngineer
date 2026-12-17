import type {
  DashboardDTO,
  HeroState,
  RaceEvent,
  RaceState,
  SessionEvent,
} from '@iracing-engineer/types';
import { buildDashboard, type DashboardInputs } from './dashboard.utils.js';

/**
 * A viewer's view of the live session (Docs/Specs/live-views.md §2): the session and one car, or no car (`field`) for a
 * member whose car is unknown.
 */
export interface View {
  sessionKey: string;
  carIdx: number | null;
}

export type LiveFeed = 'dashboard' | 'race' | 'events' | 'explorer';

export function sameView(a: View | null, b: View | null): boolean {
  return a === b || (a !== null && b !== null && a.sessionKey === b.sessionKey && a.carIdx === b.carIdx);
}

/** `<sessionKey>:<carIdx>`, or `<sessionKey>:field` without a car. */
export function viewKey(view: View): string {
  return `${view.sessionKey}:${view.carIdx ?? 'field'}`;
}

/** The room a feed's view publishes to. The explorer only says "changed", so its room is per session. */
export function roomOf(feed: LiveFeed, view: View): string {
  return feed === 'explorer' ? `explorer:${view.sessionKey}` : `${feed}:${viewKey(view)}`;
}

/** The live session's player car: the one car with car data (fuel, inputs), from the accepted client. */
export function playerCarOf(
  sessionInfo: Pick<SessionEvent, 'player_car_idx'> | null | undefined,
  race: Pick<RaceState, 'session'>,
): number | null {
  return sessionInfo?.player_car_idx ?? race.session?.playerCarIdx ?? null;
}

/** The car-data fields of `HeroState`; only the player car has them. */
export const CAR_DATA_NULLS = {
  fuelLevel: null,
  fuelUsePerHour: null,
  brake: null,
  throttle: null,
  latAccel: null,
  longAccel: null,
  speed: null,
  gear: null,
  waterTemp: null,
  oilTemp: null,
  incidentCount: null,
  lapDeltaToBest: null,
  lapCurrentTime: null,
} as const satisfies Partial<HeroState>;

function isPlayerView(view: View, playerCar: number | null): boolean {
  return view.carIdx !== null && view.carIdx === playerCar;
}

/**
 * The race state a view sees: `hero` is the viewer's car. The player car keeps its car data; another car is its field
 * entry with the car data null; `field` has no hero. Returns a copy: the snapshot is the live object.
 */
export function raceView(race: RaceState, view: View, playerCar: number | null): RaceState {
  let hero: HeroState | null = null;
  if (isPlayerView(view, playerCar)) hero = race.hero;
  else if (view.carIdx !== null && race.field[view.carIdx])
    hero = { ...race.field[view.carIdx], ...CAR_DATA_NULLS };
  return { ...race, hero };
}

/**
 * The dashboard a view sees. The player car's is the full snapshot; any other view keeps the session, the stream ages
 * and the field data of its car (position, lap progress, pit road), and has no strategy.
 */
export function dashboardView(i: DashboardInputs, view: View, playerCar: number | null): DashboardDTO {
  const dto = buildDashboard(i);
  if (isPlayerView(view, playerCar)) return dto;
  const car = view.carIdx === null ? undefined : i.race.field[view.carIdx];
  const t = dto.telemetry;
  return {
    ...dto,
    telemetry: {
      liveAgeMs: t.liveAgeMs,
      sessionAgeMs: t.sessionAgeMs,
      stale: t.stale,
      speedKph: null,
      gear: null,
      rpm: null,
      throttle: null,
      brake: null,
      lap: null,
      lapDistPct: car?.lapDistPct ?? null,
      onPitRoad: car?.onPitRoad ?? null,
      fuelLevel: null,
      fuelPct: null,
      position: car?.position || null,
      classPosition: car?.classPosition || null,
      incidents: null,
      lapDeltaToBest: null,
    },
    strategy: null,
  };
}

/** `hero:*` events are about the player car, so only its view sees them. */
export function eventVisible(event: Pick<RaceEvent, 'type'>, view: View, playerCar: number | null): boolean {
  return !event.type.startsWith('hero:') || isPlayerView(view, playerCar);
}
