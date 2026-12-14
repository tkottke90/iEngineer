import type { DashboardDTO } from '@iracing-engineer/types';

export type LiveStatus = 'loading' | 'ready' | 'error';

/** What a component renders from. Replaced, never mutated, so a changed snapshot is a new object. */
export interface LiveSnapshot<T> {
  /** The last value the server sent; kept through errors so the page can show what it last knew. */
  data: T | null;
  status: LiveStatus;
  error: Error | null;
  /** When `data` arrived (ms since the epoch). */
  receivedAt: number | null;
}

export type DashboardSnapshot = LiveSnapshot<DashboardDTO>;

/** A live feed's value as the browser last knew it, with the helpers that change it. */
export class LiveState<T> {
  #snapshot: LiveSnapshot<T> = { data: null, status: 'loading', error: null, receivedAt: null };
  readonly #listeners = new Set<() => void>();

  get snapshot(): LiveSnapshot<T> {
    return this.#snapshot;
  }

  update(data: T, receivedAt = Date.now()): void {
    this.#set({ data, status: 'ready', error: null, receivedAt });
  }

  fail(error: Error): void {
    this.#set({ ...this.#snapshot, status: 'error', error });
  }

  reset(): void {
    this.#set({ data: null, status: 'loading', error: null, receivedAt: null });
  }

  /** Calls `listener` after every change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(snapshot: LiveSnapshot<T>): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }
}
