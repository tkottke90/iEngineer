import type {
  CarState,
  DerivedSignals,
  HeroState,
  RaceState as RaceStateSnapshot,
  SessionState
} from '@iracing-engineer/types';

function initial(): RaceStateSnapshot {
  return {
    session: null as unknown as SessionState,
    field: {},
    hero: null,
    signals: {
      pitWindowOpen: false,
      activeBattles: [],
      gaps: []
    }
  };
}

/**
 * Field-wide race state: the session, every car, the player's car and the derived signals. A port of the hub's
 * `state/race-state.ts`, which was a `globalThis` module; here it is one instance on `app.race`.
 */
export class RaceState {
  private readonly state: RaceStateSnapshot = initial();

  /** Clear field, hero and signals (new session). The session is set separately. */
  reset(): void {
    const fresh = initial();
    this.state.session = fresh.session;
    this.state.field = fresh.field;
    this.state.hero = fresh.hero;
    this.state.signals = fresh.signals;
  }

  setSession(session: SessionState): void {
    this.state.session = session;
  }

  updateCarState(carIdx: number, update: Partial<CarState>): void {
    this.state.field[carIdx] = { ...this.state.field[carIdx], ...update } as CarState;
  }

  setHeroState(hero: HeroState | null): void {
    this.state.hero = hero;
  }

  updateSignals(signals: Partial<DerivedSignals>): void {
    this.state.signals = { ...this.state.signals, ...signals };
  }

  /** The live state object (not a copy), as the hub's `getSnapshot()` returned it. */
  getSnapshot(): RaceStateSnapshot {
    return this.state;
  }
}
