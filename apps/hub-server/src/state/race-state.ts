import type Redis from 'ioredis';
import type {
  RaceState,
  SessionState,
  CarState,
  HeroState,
  DerivedSignals,
} from '@iracing-engineer/types';

function initial(): RaceState {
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

// Anchored on globalThis so the pipeline and page loaders share one instance
// even when Vite dev loads them through different module graphs.
const KEY = Symbol.for('iracing-engineer.race-state');
type G = typeof globalThis & { [KEY]?: RaceState };
const g = globalThis as G;
if (!g[KEY]) g[KEY] = initial();
const state: RaceState = g[KEY]!;

/** Clear field, hero and signals (new session). The session is set separately. */
export function resetRaceState(): void {
  const fresh = initial();
  state.session = fresh.session;
  state.field = fresh.field;
  state.hero = fresh.hero;
  state.signals = fresh.signals;
}

export function setSession(session: SessionState): void {
  state.session = session;
}

export function updateCarState(carIdx: number, update: Partial<CarState>): void {
  state.field[carIdx] = { ...state.field[carIdx], ...update } as CarState;
}

export function setHeroState(hero: HeroState | null): void {
  state.hero = hero;
}

export function updateSignals(signals: Partial<DerivedSignals>): void {
  state.signals = { ...state.signals, ...signals };
}

export function getSnapshot(): RaceState {
  return state;
}

export async function writeKvSnapshot(commandConn: Redis, sessionId: string): Promise<void> {
  const json = JSON.stringify(state);
  await Promise.all([
    commandConn.setex(`hub:race-state:${sessionId}`, 7200, json),
    commandConn.setex('hub:race-state:latest', 7200, json),
  ]);
}
