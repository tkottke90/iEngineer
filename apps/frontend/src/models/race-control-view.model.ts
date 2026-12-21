import type { RaceState } from '@iracing-engineer/types';
import { batch, signal, type ReadonlySignal } from '@preact/signals';

export type RaceControlViewName = 'driver' | 'spotter' | 'schedule';

/** iRacing's TrkLoc for a car that is not in the world (its driver is out of it). */
const NOT_IN_WORLD = -1;

/**
 * Whether the user is driving any car in the field: a car whose current driver is the user's iRacing customer id and
 * that is in the world (the pit stall counts). Read from the field rather than the player's car, because in a team race
 * a teammate's rig may be the one publishing while the user drives.
 */
export function isUserInCar(race: RaceState | null, iracingId: string | null): boolean {
  if (!race || !iracingId) return false;
  return Object.values(race.field ?? {}).some(
    (car) => car.driverId === iracingId && car.trackSurface !== NOT_IN_WORLD,
  );
}

/**
 * Which Race Control view shows, and the Auto rule: with Auto on, getting in the car switches to Driver and getting out
 * to Spotter. A view picked by hand, Schedule included, sticks until the in-car state next changes.
 */
export class RaceControlView {
  readonly #view = signal<RaceControlViewName>('driver');
  readonly #auto = signal(false);
  #inCar: boolean | null = null;

  constructor(view: RaceControlViewName = 'driver', auto = false) {
    this.#view.value = view;
    this.#auto.value = auto;
  }

  get view(): ReadonlySignal<RaceControlViewName> {
    return this.#view;
  }

  get auto(): ReadonlySignal<boolean> {
    return this.#auto;
  }

  /** The user's current in-car state. The first one known counts as a change. */
  observe(inCar: boolean): void {
    const changed = inCar !== this.#inCar;
    this.#inCar = inCar;
    if (this.#auto.peek() && changed) this.#view.value = inCar ? 'driver' : 'spotter';
  }

  /** A view picked by hand. */
  choose(view: RaceControlViewName): void {
    this.#view.value = view;
  }

  /** Turning Auto on applies the current in-car state at once; readers see one change. */
  setAuto(on: boolean): void {
    batch(() => {
      this.#auto.value = on;
      if (on && this.#inCar !== null) this.#view.value = this.#inCar ? 'driver' : 'spotter';
    });
  }
}
