import type { RaceState } from '@iracing-engineer/types';

export type RaceControlViewName = 'driver' | 'spotter';

/** iRacing's TrkLoc for a car that is not in the world (its driver is out of it). */
const NOT_IN_WORLD = -1;

/**
 * Whether the user is driving any car in the field: a car whose current driver is the user's iRacing customer id and
 * that is in the world (the pit stall counts). Read from the field rather than the player's car, because in a team race
 * a teammate's rig may be the one publishing while the user drives.
 */
export function isUserInCar(race: RaceState | null, iracingId: string | null): boolean {
  if (!race || !iracingId) return false;
  return Object.values(race.field ?? {}).some((car) => car.driverId === iracingId && car.trackSurface !== NOT_IN_WORLD);
}

/**
 * Which Race Control view shows, and the Auto rule: with Auto on, getting in the car switches to Driver and getting out
 * to Spotter. A view picked by hand sticks until the in-car state next changes.
 */
export class RaceControlView {
  #view: RaceControlViewName;
  #auto: boolean;
  #inCar: boolean | null = null;
  readonly #listeners = new Set<() => void>();

  constructor(view: RaceControlViewName = 'driver', auto = false) {
    this.#view = view;
    this.#auto = auto;
  }

  get view(): RaceControlViewName {
    return this.#view;
  }

  get auto(): boolean {
    return this.#auto;
  }

  /** The user's current in-car state. The first one known counts as a change. */
  observe(inCar: boolean): void {
    const changed = inCar !== this.#inCar;
    this.#inCar = inCar;
    if (this.#auto && changed) this.#show(inCar ? 'driver' : 'spotter');
  }

  /** A view picked by hand. */
  choose(view: RaceControlViewName): void {
    this.#show(view);
  }

  /** Turning Auto on applies the current in-car state at once. */
  setAuto(on: boolean): void {
    if (on === this.#auto) return;
    this.#auto = on;
    if (on && this.#inCar !== null) this.#show(this.#inCar ? 'driver' : 'spotter', true);
    else this.#notify();
  }

  /** Calls `listener` after every change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #show(view: RaceControlViewName, force = false): void {
    if (view === this.#view && !force) return;
    this.#view = view;
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
