import type {
  CarState,
  DerivedSignals,
  HeroState,
  RaceState as RaceStateSnapshot,
  SessionState,
} from '@iracing-engineer/types';

function initial(): RaceStateSnapshot {
  return {
    session: null as unknown as SessionState,
    field: {},
    hero: null,
    signals: {
      pitWindowOpen: false,
      activeBattles: [],
      gaps: [],
    },
  };
}

/** An analysed car's hero snapshot and its own pit window (Docs/Specs/per-car-analysis.md §2). */
export interface AnalysedCar {
  hero: HeroState | null;
  pitWindowOpen: boolean;
}

/**
 * Field-wide race state: the session, every car, each analysed car's hero snapshot and the derived signals. The
 * snapshot's `hero` and `signals.pitWindowOpen` are the player car's (the field client's), as on the hub. A port of the
 * hub's `state/race-state.ts`, which was a `globalThis` module; here it is one instance per session context.
 */
export class RaceState {
  private readonly state: RaceStateSnapshot = initial();
  private readonly cars = new Map<number, AnalysedCar>();

  /** Clear field, hero and signals (new session). The session is set separately. */
  reset(): void {
    const fresh = initial();
    this.state.session = fresh.session;
    this.state.field = fresh.field;
    this.state.hero = fresh.hero;
    this.state.signals = fresh.signals;
    this.cars.clear();
  }

  setSession(session: SessionState): void {
    this.state.session = session;
  }

  updateCarState(carIdx: number, update: Partial<CarState>): void {
    this.state.field[carIdx] = { ...this.state.field[carIdx], ...update } as CarState;
  }

  /** An analysed car's hero snapshot; the player car's is also the snapshot's `hero`. */
  setCarState(carIdx: number, hero: HeroState): void {
    this.car(carIdx).hero = hero;
    if (carIdx === this.state.session?.playerCarIdx) this.state.hero = hero;
  }

  /** An analysed car's pit window; the player car's is also the snapshot's `signals.pitWindowOpen`. */
  setCarPitWindow(carIdx: number, pitWindowOpen: boolean): void {
    this.car(carIdx).pitWindowOpen = pitWindowOpen;
    if (carIdx === this.state.session?.playerCarIdx) this.updateSignals({ pitWindowOpen });
  }

  /** An analysed car's state, or null for a car without analysis. */
  analysedCar(carIdx: number): AnalysedCar | null {
    return this.cars.get(carIdx) ?? null;
  }

  private car(carIdx: number): AnalysedCar {
    let car = this.cars.get(carIdx);
    if (!car) {
      car = { hero: null, pitWindowOpen: false };
      this.cars.set(carIdx, car);
    }
    return car;
  }

  updateSignals(signals: Partial<DerivedSignals>): void {
    this.state.signals = { ...this.state.signals, ...signals };
  }

  /** The live state object (not a copy), as the hub's `getSnapshot()` returned it. */
  getSnapshot(): RaceStateSnapshot {
    return this.state;
  }
}
