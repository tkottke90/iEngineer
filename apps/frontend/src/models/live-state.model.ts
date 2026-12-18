import type { DashboardDTO } from '@iracing-engineer/types';
import { signal, type ReadonlySignal } from '@preact/signals';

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
  readonly #snapshot = signal<LiveSnapshot<T>>({
    data: null,
    status: 'loading',
    error: null,
    receivedAt: null,
  });

  get snapshot(): ReadonlySignal<LiveSnapshot<T>> {
    return this.#snapshot;
  }

  update(data: T, receivedAt = Date.now()): void {
    this.#snapshot.value = { data, status: 'ready', error: null, receivedAt };
  }

  fail(error: Error): void {
    this.#snapshot.value = { ...this.#snapshot.peek(), status: 'error', error };
  }

  reset(): void {
    this.#snapshot.value = { data: null, status: 'loading', error: null, receivedAt: null };
  }
}
