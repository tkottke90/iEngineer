import type { RaceEvent } from '@iracing-engineer/types';

/** The most events the feed keeps in memory. */
const CAP = 300;

export interface EventLogSnapshot {
  sessionId: string | null;
  /** Newest first. */
  events: RaceEvent[];
}

/** The same event delivered twice: in the subscribe reply and as a push. */
function sameEvent(a: RaceEvent, b: RaceEvent): boolean {
  return (
    a.type === b.type &&
    a.sessionTime === b.sessionTime &&
    a.lapNumber === b.lapNumber &&
    JSON.stringify(a.payload) === JSON.stringify(b.payload)
  );
}

/** The current session's race events as the browser knows them, newest first. Each change replaces the snapshot. */
export class EventLog {
  #snapshot: EventLogSnapshot = { sessionId: null, events: [] };
  readonly #listeners = new Set<() => void>();

  get snapshot(): EventLogSnapshot {
    return this.#snapshot;
  }

  /** The subscribe reply: the session's newest events, newest first. */
  load(sessionId: string | null, events: RaceEvent[]): void {
    this.#set({ sessionId, events: events.slice(0, CAP) });
  }

  /** One new event. An event from another session starts that session's log. */
  add(event: RaceEvent): void {
    const { sessionId, events } = this.#snapshot;
    if (event.sessionId !== sessionId) return this.#set({ sessionId: event.sessionId, events: [event] });
    if (events[0] && sameEvent(events[0], event)) return;
    this.#set({ sessionId, events: [event, ...events].slice(0, CAP) });
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(snapshot: EventLogSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }
}
