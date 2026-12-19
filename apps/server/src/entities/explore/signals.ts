import { EXPLORE_KINDS, type ExploreKind, type ExploreVersions } from '@iracing-engineer/types';
import type { WebsocketEvent } from '../../types/websockets.js';
import type { PersistRecord } from '../../types/persist-records.js';

/** What a committed batch wrote: each session's kinds of rows, and the sessions it ended. */
export interface Written {
  kinds: Map<string, Set<ExploreKind>>;
  ended: Set<string>;
}

/** The live sessions and kinds a batch wrote (Docs/Specs/live-session-charts.md §2). Other records are not read live. */
export function writtenKinds(batch: readonly PersistRecord[]): Written {
  const kinds = new Map<string, Set<ExploreKind>>();
  const ended = new Set<string>();
  const add = (sessionKey: string, kind: ExploreKind) => {
    const set = kinds.get(sessionKey) ?? new Set<ExploreKind>();
    set.add(kind);
    kinds.set(sessionKey, set);
  };
  for (const r of batch) {
    switch (r.kind) {
      case 'lap':
        add(r.record.sessionKey, 'laps');
        break;
      case 'pit_stop':
        add(r.record.sessionKey, 'pit_stops');
        break;
      case 'stint':
        add(r.sessionKey, 'stints');
        break;
      case 'occupancy':
        add(r.sessionKey, 'occupancy');
        break;
      case 'car_sample':
        add(r.sample.sessionKey, 'car_samples');
        break;
      case 'sample':
        add(r.sample.sessionKey, 'telemetry_samples');
        break;
      case 'session_end':
        ended.add(r.sessionKey);
        break;
    }
  }
  return { kinds, ended };
}

export interface ExploreSignalDeps {
  /** Sends to the session's `explore` room. */
  publish: (sessionKey: string, event: WebsocketEvent) => void;
  /** Sockets in the session's room: with none, nothing is sent (the versions still move). */
  subscribers: (sessionKey: string) => number;
}

/** How long an ended session's versions are kept, for a result fetched after its last signal. */
const KEEP_ENDED_MS = 10 * 60_000;

/**
 * Counts each live session's written batches per kind, and tells the session's room (Docs/Specs/live-session-charts.md
 * §2). A session's first change goes out at once, then at most every `signalMs`, the last change always sent. A session's
 * end goes out at once, so its viewers read it in full.
 */
export class ExploreSignals {
  readonly #versions = new Map<string, Record<ExploreKind, number>>();
  readonly #ended = new Map<string, number>();
  readonly #sentAt = new Map<string, number>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly deps: ExploreSignalDeps,
    private readonly signalMs: number,
  ) {}

  onWritten(batch: readonly PersistRecord[]): void {
    const { kinds, ended } = writtenKinds(batch);
    for (const [key, written] of kinds) {
      const versions = this.#of(key);
      for (const kind of written) versions[kind]++;
      if (!ended.has(key)) this.#schedule(key);
    }
    for (const key of ended) {
      const versions = this.#of(key);
      for (const kind of EXPLORE_KINDS) versions[kind]++;
      this.#ended.set(key, Date.now());
      this.#send(key);
    }
    this.#prune();
  }

  /** A session's versions, or none when nothing of it has been written since the server started. */
  versionsOf(sessionKey: string): ExploreVersions | undefined {
    const v = this.#versions.get(sessionKey);
    return v ? { ...v } : undefined;
  }

  stop(): void {
    for (const t of this.#timers.values()) clearTimeout(t);
    this.#timers.clear();
  }

  #of(key: string): Record<ExploreKind, number> {
    let v = this.#versions.get(key);
    if (!v) {
      v = Object.fromEntries(EXPLORE_KINDS.map((k) => [k, 0])) as Record<ExploreKind, number>;
      this.#versions.set(key, v);
    }
    return v;
  }

  #schedule(key: string): void {
    if (this.#timers.has(key)) return;
    const wait = (this.#sentAt.get(key) ?? -Infinity) + this.signalMs - Date.now();
    if (wait <= 0) {
      this.#send(key);
      return;
    }
    const timer = setTimeout(() => {
      this.#timers.delete(key);
      this.#send(key);
    }, wait);
    timer.unref?.();
    this.#timers.set(key, timer);
  }

  #send(key: string): void {
    const timer = this.#timers.get(key);
    if (timer) clearTimeout(timer);
    this.#timers.delete(key);
    this.#sentAt.set(key, Date.now());
    if (this.deps.subscribers(key) === 0) return;
    this.deps.publish(key, {
      type: 'explore:changed',
      details: { sessionKey: key, versions: this.versionsOf(key) ?? {} },
    });
  }

  #prune(): void {
    const before = Date.now() - KEEP_ENDED_MS;
    for (const [key, at] of this.#ended) {
      if (at > before) continue;
      this.#ended.delete(key);
      this.#versions.delete(key);
      this.#sentAt.delete(key);
      const timer = this.#timers.get(key);
      if (timer) clearTimeout(timer);
      this.#timers.delete(key);
    }
  }
}
