import type {
  DashboardDTO,
  HeroState,
  RaceEvent,
  RaceState,
  SessionEvent,
} from '@iracing-engineer/types';
import { buildDashboard, type DashboardInputs } from './dashboard.utils.js';
import type { AnalysedCar } from '../entities/race-state.js';

/**
 * A viewer's view of the live session (Docs/Specs/live-views.md §2): the session and one car, or no car (`field`) for a
 * member whose car is unknown.
 */
export interface View {
  sessionKey: string;
  carIdx: number | null;
}

export type LiveFeed = 'dashboard' | 'race' | 'events' | 'explorer' | 'explore';

export function sameView(a: View | null, b: View | null): boolean {
  return a === b || (a !== null && b !== null && a.sessionKey === b.sessionKey && a.carIdx === b.carIdx);
}

/** `<sessionKey>:<carIdx>`, or `<sessionKey>:field` without a car. */
export function viewKey(view: View): string {
  return `${view.sessionKey}:${view.carIdx ?? 'field'}`;
}

/** The room a feed's view publishes to. The explorers only say "changed", so their rooms are per session. */
export function roomOf(feed: LiveFeed, view: View): string {
  return feed === 'explorer' || feed === 'explore' ? `${feed}:${view.sessionKey}` : `${feed}:${viewKey(view)}`;
}

/** The live session's player car: the field client's car, the snapshot's hero. */
export function playerCarOf(
  sessionInfo: Pick<SessionEvent, 'player_car_idx'> | null | undefined,
  race: Pick<RaceState, 'session'>,
): number | null {
  return sessionInfo?.player_car_idx ?? race.session?.playerCarIdx ?? null;
}

/** The car-data fields of `HeroState`; only an analysed car has them. */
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

/**
 * The race state a view sees (Docs/Specs/per-car-analysis.md §3): `hero` is the viewer's car. An analysed car (`car`)
 * keeps its car data and its own pit window; another car is its field entry with the car data null and no pit window;
 * `field` has no hero. Returns a copy: the snapshot is the live object.
 */
export function raceView(race: RaceState, view: View, car: AnalysedCar | null): RaceState {
  const entry = view.carIdx === null ? undefined : race.field[view.carIdx];
  const hero: HeroState | null = car?.hero ?? (entry ? { ...entry, ...CAR_DATA_NULLS } : null);
  return { ...race, hero, signals: { ...race.signals, pitWindowOpen: car?.pitWindowOpen ?? false } };
}

/**
 * The dashboard a view sees. An analysed car's (`i` built from that car's telemetry and strategy) is the full
 * snapshot; any other view keeps the session, the stream ages and the field data of its car (position, lap progress,
 * pit road), and has no strategy.
 */
export function dashboardView(i: DashboardInputs, view: View, analysed: boolean): DashboardDTO {
  const dto = buildDashboard(i);
  if (analysed && view.carIdx !== null) return dto;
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

/**
 * A `hero:*` event is about its analysed car, so only that car's view sees it. An event from before per-car analysis
 * names no car: it was about the player car.
 */
export function eventVisible(
  event: Pick<RaceEvent, 'type' | 'carIdx'>,
  view: View,
  playerCar: number | null
): boolean {
  if (!event.type.startsWith('hero:')) return true;
  const car = event.carIdx ?? playerCar;
  return view.carIdx !== null && view.carIdx === car;
}
