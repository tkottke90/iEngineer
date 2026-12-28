import type {
  EarlierSessionLaps,
  LapRecord,
  LiveScope,
  SessionEarlierLaps,
  SessionLaps,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { batch, computed, effect, signal, untracked, type ReadonlySignal } from '@preact/signals';
import { ApiError, UnauthorizedError } from '@/services/api';
import { fetchEarlierLaps, fetchSessionLaps } from '@/services/laps.service';
import type { SocketStatus } from '@/services/socket';

/**
 * - `idle`: no followed car, or the tab has not been shown yet.
 * - `not-yours`: the followed car is not one of the caller's (404); nothing more is asked until the car changes.
 * - `error`: the last fetch failed; earlier laps are kept and a retry is scheduled while the tab is shown.
 */
export type LapHistoryStatus = 'idle' | 'loading' | 'ready' | 'error' | 'not-yours';

/** The waits between retries after a failure: then every 30 s. */
export const RETRY_MS = [5_000, 15_000, 30_000] as const;
/** A new stint is seen at the pit exit, about when its row is written: wait for the write before fetching. */
export const STINT_SETTLE_MS = 2_000;

type FetchLaps = (sessionKey: string, carIdx: number, signal: AbortSignal) => Promise<SessionLaps>;

type FetchEarlier = (
  sessionKey: string,
  carIdx: number,
  signal: AbortSignal,
) => Promise<SessionEarlierLaps>;

export interface LapHistoryDeps {
  /** The followed session and car (`live:scope`). */
  scope: ReadonlySignal<LiveScope | null>;
  connection: ReadonlySignal<SocketStatus>;
  /** The followed car's stint number, from the race feed. */
  heroStint: ReadonlySignal<number | null>;
  /** The live push, which carries only the newest laps. */
  strategy: ReadonlySignal<StrategySnapshot | null>;
  fetchLaps?: FetchLaps;
  fetchEarlier?: FetchEarlier;
}

interface Target {
  key: string;
  sessionKey: string;
  carIdx: number;
}

/**
 * Our car's lap history for the Pit plan's Laps tab (Docs/Specs/race-control-lap-history.md §2): the whole session from
 * the server, fetched when the tab is first shown, when the followed car changes, when a new stint starts and when the
 * socket reconnects. Between fetches `live` keeps every pushed lap (`mergeLaps`). Call `start()` while mounted.
 */
export class LapHistoryModel {
  /** True while the Laps tab is selected. */
  readonly shown = signal(false);

  readonly #status = signal<LapHistoryStatus>('idle');
  readonly #fetched = signal<SessionLaps | null>(null);
  readonly #live = signal<readonly LapRecord[]>([]);
  /** Stints the user opened or closed; the rest follow the default (only the newest open). */
  readonly #expanded = signal<ReadonlyMap<number | null, boolean>>(new Map());
  readonly #earlier = signal<readonly EarlierSessionLaps[]>([]);
  readonly #earlierFailed = signal(false);
  /** Earlier sessions and their stints the user opened or closed, by `sessionKey` or `sessionKey#stintNo`. */
  readonly #earlierOpen = signal<ReadonlyMap<string, boolean>>(new Map());
  readonly #target: ReadonlySignal<Target | null>;
  readonly #fetchLaps: FetchLaps;
  readonly #fetchEarlier: FetchEarlier;

  #current: Target | null | undefined = undefined;
  /** The push held when the target changed: still the previous car's, so it is not collected. */
  #stale: StrategySnapshot | null = null;
  #everShown = false;
  #controller: AbortController | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #stintTimer: ReturnType<typeof setTimeout> | null = null;
  #attempt = 0;
  #lastStint: number | null = null;
  #lastConnection: SocketStatus | null = null;
  #wasOpen = false;
  #earlierController: AbortController | null = null;
  #earlierTimer: ReturnType<typeof setTimeout> | null = null;
  #earlierAttempt = 0;

  constructor(private readonly deps: LapHistoryDeps) {
    this.#fetchLaps = deps.fetchLaps ?? ((key, car, signal) => fetchSessionLaps(key, car, signal));
    this.#fetchEarlier =
      deps.fetchEarlier ?? ((key, car, signal) => fetchEarlierLaps(key, car, signal));
    let last: Target | null = null;
    // One object per session and car, so a scope push that changes nothing else is not a new target.
    this.#target = computed(() => {
      const scope = deps.scope.value;
      const next =
        scope && scope.carIdx !== null
          ? {
              key: `${scope.sessionKey}#${scope.carIdx}`,
              sessionKey: scope.sessionKey,
              carIdx: scope.carIdx,
            }
          : null;
      if (next?.key !== last?.key) last = next;
      return last;
    });
  }

  get status(): ReadonlySignal<LapHistoryStatus> {
    return this.#status;
  }

  get fetched(): ReadonlySignal<SessionLaps | null> {
    return this.#fetched;
  }

  /** Every lap pushed for the followed car, by lap number; a later push of a lap wins. */
  get live(): ReadonlySignal<readonly LapRecord[]> {
    return this.#live;
  }

  get expanded(): ReadonlySignal<ReadonlyMap<number | null, boolean>> {
    return this.#expanded;
  }

  /** Records a stint the user opened or closed (null: the group of a session without stints). */
  toggle(stintNo: number | null, open: boolean): void {
    const next = new Map(this.#expanded.peek());
    next.set(stintNo, open);
    this.#expanded.value = next;
  }

  /** Newest first. */
  get earlier(): ReadonlySignal<readonly EarlierSessionLaps[]> {
    return this.#earlier;
  }

  get earlierFailed(): ReadonlySignal<boolean> {
    return this.#earlierFailed;
  }

  get earlierOpen(): ReadonlySignal<ReadonlyMap<string, boolean>> {
    return this.#earlierOpen;
  }

  toggleEarlier(key: string, open: boolean): void {
    this.#earlierOpen.value = new Map(this.#earlierOpen.peek()).set(key, open);
  }

  /** Starts watching; the returned function stops it and cancels anything pending. */
  start(): () => void {
    // Each effect reads one signal; what it does next runs untracked, so it never subscribes to the rest.
    const stops = [
      effect(() => {
        const target = this.#target.value;
        untracked(() => this.#onTarget(target));
      }),
      effect(() => {
        const shown = this.shown.value;
        untracked(() => this.#onShown(shown));
      }),
      effect(() => {
        const stint = this.deps.heroStint.value;
        untracked(() => this.#onStint(stint));
      }),
      effect(() => {
        const strategy = this.deps.strategy.value;
        untracked(() => this.#onStrategy(strategy));
      }),
      effect(() => {
        const connection = this.deps.connection.value;
        untracked(() => this.#onConnection(connection));
      }),
    ];
    return () => {
      for (const stop of stops) stop();
      this.#abort();
      this.#abortEarlier();
      this.#clearTimers();
    };
  }

  #onTarget(target: Target | null): void {
    if (target === this.#current) return;
    if (this.#current !== undefined) this.#stale = this.deps.strategy.peek();
    this.#current = target;
    this.#abort();
    this.#abortEarlier();
    this.#clearTimers();
    this.#attempt = 0;
    this.#earlierAttempt = 0;
    this.#lastStint = null;
    batch(() => {
      this.#fetched.value = null;
      this.#live.value = [];
      this.#expanded.value = new Map();
      this.#status.value = 'idle';
      this.#earlier.value = [];
      this.#earlierFailed.value = false;
      this.#earlierOpen.value = new Map();
    });
    if (target && this.#everShown) this.#loadBoth();
  }

  /** Collected whether or not the tab is shown: a lap that rolls off the push is not fetched again. */
  #onStrategy(strategy: StrategySnapshot | null): void {
    if (!strategy || strategy === this.#stale) return;
    if (strategy.sessionKey !== this.#current?.sessionKey) return;
    const byLap = new Map(this.#live.peek().map((l) => [l.lap, l]));
    let changed = false;
    for (const lap of strategy.laps) {
      // Every push repeats its laps: only a new or altered one is worth a render.
      if (JSON.stringify(byLap.get(lap.lap)) === JSON.stringify(lap)) continue;
      byLap.set(lap.lap, lap);
      changed = true;
    }
    if (changed) this.#live.value = [...byLap.values()];
  }

  #onShown(shown: boolean): void {
    if (!shown) {
      // Retries are for someone looking: they stop with the tab, and resume when it is shown again.
      this.#clearRetry();
      this.#clearEarlierRetry();
      return;
    }
    if (!this.#everShown) {
      this.#everShown = true;
      if (this.#current) this.#loadBoth();
      return;
    }
    if (this.#status.peek() === 'error' && !this.#retryTimer && !this.#controller)
      this.#scheduleRetry();
    // A fetch that failed or was still pending lost its retry when the tab was hidden.
    if (this.#earlierAttempt > 0 && !this.#earlierTimer && !this.#earlierController)
      this.#scheduleEarlier();
  }

  #onStint(stint: number | null): void {
    if (stint === null || stint === this.#lastStint) return;
    const newestFetched = Math.max(
      0,
      ...(this.#fetched.peek()?.stints.map((s) => s.stintNo) ?? []),
    );
    if (stint <= newestFetched) return;
    this.#lastStint = stint;
    if (!this.#everShown || !this.#current || this.#status.peek() === 'not-yours') return;
    if (this.#stintTimer) clearTimeout(this.#stintTimer);
    this.#stintTimer = setTimeout(() => {
      this.#stintTimer = null;
      void this.#load();
    }, STINT_SETTLE_MS);
  }

  #onConnection(connection: SocketStatus): void {
    const reconnected = connection === 'open' && this.#wasOpen && this.#lastConnection !== 'open';
    this.#lastConnection = connection;
    if (connection === 'open') this.#wasOpen = true;
    if (reconnected && this.#everShown && this.#current && this.#status.peek() !== 'not-yours')
      this.#loadBoth();
  }

  #loadBoth(): void {
    void this.#load();
    void this.#loadEarlier();
  }

  /** Finished sessions do not change, so this is not repeated on a new stint. */
  async #loadEarlier(): Promise<void> {
    const target = this.#current;
    if (!target) return;
    this.#abortEarlier();
    const controller = new AbortController();
    this.#earlierController = controller;

    let answer: SessionEarlierLaps;
    try {
      answer = await this.#fetchEarlier(target.sessionKey, target.carIdx, controller.signal);
    } catch (error) {
      if (this.#earlierController !== controller) return;
      this.#earlierController = null;
      // Signed out, or not the caller's car: the current session's fetch says so.
      if (error instanceof UnauthorizedError) return;
      if (error instanceof ApiError && error.status === 404) return;
      this.#earlierFailed.value = true;
      this.#scheduleEarlier();
      return;
    }
    if (this.#earlierController !== controller) return;
    this.#earlierController = null;
    batch(() => {
      this.#earlierFailed.value = false;
      this.#earlier.value = answer.sessions;
    });
    // A session that has only just opened has no car rows yet.
    if (answer.pending) this.#scheduleEarlier();
    else this.#earlierAttempt = 0;
  }

  #scheduleEarlier(): void {
    this.#clearEarlierRetry();
    this.#earlierAttempt = Math.max(this.#earlierAttempt, 1);
    if (!this.shown.peek()) return;
    const wait = RETRY_MS[Math.min(this.#earlierAttempt, RETRY_MS.length) - 1];
    this.#earlierTimer = setTimeout(() => {
      this.#earlierTimer = null;
      this.#earlierAttempt += 1;
      void this.#loadEarlier();
    }, wait);
  }

  #abortEarlier(): void {
    this.#earlierController?.abort();
    this.#earlierController = null;
  }

  #clearEarlierRetry(): void {
    if (this.#earlierTimer) clearTimeout(this.#earlierTimer);
    this.#earlierTimer = null;
  }

  async #load(): Promise<void> {
    const target = this.#current;
    if (!target) return;
    this.#abort();
    this.#clearRetry();
    const controller = new AbortController();
    this.#controller = controller;
    // A retry keeps its error showing ("retrying") rather than flashing back to loading.
    if (this.#status.peek() !== 'error') this.#status.value = 'loading';

    let laps: SessionLaps;
    try {
      laps = await this.#fetchLaps(target.sessionKey, target.carIdx, controller.signal);
    } catch (error) {
      if (this.#controller !== controller) return;
      this.#controller = null;
      if (
        error instanceof ApiError &&
        error.status === 404 &&
        !(error instanceof UnauthorizedError)
      ) {
        batch(() => {
          this.#fetched.value = null;
          this.#status.value = 'not-yours';
        });
        return;
      }
      this.#status.value = 'error';
      // Signed out: the app is on its way to the sign-in page, so there is nothing to retry.
      if (!(error instanceof UnauthorizedError)) this.#scheduleRetry();
      return;
    }
    if (this.#controller !== controller) return;
    this.#controller = null;
    this.#attempt = 0;
    batch(() => {
      this.#fetched.value = laps;
      this.#status.value = 'ready';
    });
  }

  #scheduleRetry(): void {
    if (!this.shown.peek()) return;
    const wait = RETRY_MS[Math.min(this.#attempt, RETRY_MS.length - 1)];
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      // Counted when it runs: a retry cancelled by hiding the tab does not lengthen the next wait.
      this.#attempt += 1;
      void this.#load();
    }, wait);
  }

  #abort(): void {
    this.#controller?.abort();
    this.#controller = null;
  }

  #clearRetry(): void {
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }

  #clearTimers(): void {
    this.#clearRetry();
    this.#clearEarlierRetry();
    if (this.#stintTimer) clearTimeout(this.#stintTimer);
    this.#stintTimer = null;
  }
}
