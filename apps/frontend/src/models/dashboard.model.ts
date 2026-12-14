import type { DashboardDTO } from '@iracing-engineer/types';

export type DashboardStatus = 'loading' | 'ready' | 'error';

/** What a component renders from. Replaced, never mutated, so a changed snapshot is a new object. */
export interface DashboardSnapshot {
  /** The last snapshot the server sent; kept through errors so the page can show what it last knew. */
  dashboard: DashboardDTO | null;
  status: DashboardStatus;
  error: Error | null;
  /** When `dashboard` arrived (ms since the epoch). */
  receivedAt: number | null;
}

const INITIAL: DashboardSnapshot = { dashboard: null, status: 'loading', error: null, receivedAt: null };

/** The dashboard as the browser last knew it, with the helpers that change it. */
export class DashboardState {
  #snapshot = INITIAL;
  readonly #listeners = new Set<() => void>();

  get snapshot(): DashboardSnapshot {
    return this.#snapshot;
  }

  update(dashboard: DashboardDTO, receivedAt = Date.now()): void {
    this.#set({ dashboard, status: 'ready', error: null, receivedAt });
  }

  fail(error: Error): void {
    this.#set({ ...this.#snapshot, status: 'error', error });
  }

  reset(): void {
    this.#set(INITIAL);
  }

  /** Calls `listener` after every change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(snapshot: DashboardSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }
}
