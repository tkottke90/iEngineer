import { randomBytes } from 'node:crypto';
import {
  AGENT_EVENT_TYPES,
  type AgentEvent,
  type AgentEventType,
  type RaceEvent,
} from '@iracing-engineer/types';
import { eventVisible, type View } from '../utils/live-view.utils.js';

/** A live session's cars, as events name them. */
export interface EventCars {
  playerCar: number | null;
  car: (carIdx: number) => { carNumber: string; driverName: string } | null;
}

const isOffered = (type: string): type is AgentEventType =>
  (AGENT_EVENT_TYPES as readonly string[]).includes(type);

/** Without a choice: the session's own events and the viewed car's. Competitors and gaps are frequent. */
export function wants(types: readonly string[] | undefined, type: string): boolean {
  if (!isOffered(type)) return false;
  return types?.length
    ? types.includes(type)
    : type.startsWith('session:') || type.startsWith('hero:');
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const text = (v: unknown): string => String(v ?? 'unknown').replace(/_/g, ' ');
const round = (v: unknown): string => num(v)?.toFixed(1) ?? '?';

export function formatEvent(event: RaceEvent, cars: EventCars): AgentEvent {
  const p = event.payload;
  const type = event.type as string as AgentEventType;
  const carIdx = type.startsWith('session:') || type.startsWith('gap:') ? null : event.carIdx;
  const own = carIdx ?? (type.startsWith('hero:') ? cars.playerCar : null);
  const car = own === null || own === undefined ? null : cars.car(own);
  const name = (idx: unknown) => {
    const found = num(idx) === null ? null : cars.car(idx as number);
    return found ? `#${found.carNumber} ${found.driverName}` : 'a car';
  };
  const who = car ? `#${car.carNumber}` : 'The car';
  const pair = () => `${name(p.trailCarIdx)} behind ${name(p.leadCarIdx)}`;
  const messages: Record<AgentEventType, () => string> = {
    'session:phase_change': () => `Session is now ${text(p.to)} (was ${text(p.from)})`,
    'session:flag_yellow': () => 'Caution flag',
    'session:flag_green': () => 'Green flag',
    'session:flag_checkered': () => 'Chequered flag',
    'session:safety_car_deployed': () => 'Safety car out',
    'session:safety_car_cleared': () => 'Safety car in',
    'hero:lap_complete': () =>
      `${who} completed lap ${text(event.lapNumber)}` +
      (num(p.lapTime) === null ? '' : ` in ${(p.lapTime as number).toFixed(3)} s`),
    'hero:pit_entry': () => `${who} entered pit road`,
    'hero:pit_exit': () => `${who} left pit road`,
    'hero:position_change': () => `${who} moved from P${text(p.from)} to P${text(p.to)}`,
    'hero:incident': () => `${who} had an incident`,
    'hero:status_change': () => `${who} is now ${text(p.to)} (was ${text(p.from)})`,
    'hero:blue_flag': () => `${who} is shown the blue flag`,
    'hero:blue_flag_cleared': () => `${who} no longer has the blue flag`,
    'hero:fuel_critical': () => `${who} is low on fuel: ${round(p.lapsOfFuel)} laps left`,
    'hero:pit_window_open': () => `${who}: the pit window is open`,
    'hero:pace_degradation': () => `${who}: pace is dropping off`,
    'hero:tow': () => `${who} is being towed or was reset to the pits`,
    'hero:repair_cleared': () => `${who}: repairs marked done`,
    'competitor:pit_entry': () => `${name(own)} entered pit road`,
    'competitor:pit_exit': () => `${name(own)} left pit road`,
    'competitor:position_change': () =>
      `${name(own)} moved from P${text(p.from)} to P${text(p.to)}`,
    'competitor:status_change': () => `${name(own)} is now ${text(p.to)}`,
    'gap:closing': () => `${pair()} is closing, gap ${round(p.gapSeconds)} s`,
    'gap:battle': () => `${pair()}: battle, gap ${round(p.gapSeconds)} s`,
    'gap:resolved': () => `${pair()}: the battle is over`,
    'gap:pulling_away': () => `${name(p.leadCarIdx)} is pulling away from ${name(p.trailCarIdx)}`,
  };
  return {
    type,
    lap: event.lapNumber,
    sessionTime: event.sessionTime,
    carNumber: car?.carNumber ?? null,
    driver: car?.driverName ?? null,
    message: messages[type](),
  };
}

/** How many events a session's log keeps for catch-up, and how many sessions. */
const LOG_LENGTH = 200;
const LOG_SESSIONS = 10;
export const WAIT_MAX_SECONDS = 50;

export interface EventLogDeps {
  subscribe: (listener: (event: RaceEvent) => void) => () => void;
  /** The user's live view; null without one. */
  viewOf: (userId: number) => Promise<View | null>;
  carsOf: (sessionKey: string) => EventCars;
}

export interface WaitRequest {
  tokenId: number;
  userId: number;
  cursor?: string;
  types?: readonly AgentEventType[];
  seconds: number;
  signal?: AbortSignal;
}

export type WaitAnswer =
  | { status: 'no_session' }
  | { events: AgentEvent[]; cursor: string; sessionChanged?: true };

interface Logged {
  seq: number;
  event: RaceEvent;
  formatted: AgentEvent;
  playerCar: number | null;
}

/** The newest events of each live session, for `wait_for_events`. In memory: a restart starts again. */
export class AgentEventLog {
  readonly #logs = new Map<string, Logged[]>();
  readonly #waiters = new Set<() => void>();
  /** One wait a token: a newer call, or revoking the token, ends the older. */
  readonly #byToken = new Map<number, () => void>();
  /** Marks cursors of this run, so one from before a restart does not skip events. */
  readonly #run = randomBytes(4).toString('hex');
  #seq = 0;
  #off: () => void;

  constructor(private readonly deps: EventLogDeps) {
    this.#off = deps.subscribe((event) => this.#add(event));
  }

  async wait(request: WaitRequest): Promise<WaitAnswer> {
    this.release(request.tokenId);
    const view = await this.deps.viewOf(request.userId);
    if (!view) return { status: 'no_session' };

    const [run, seq, ...key] = (request.cursor ?? '').split(':');
    const sessionKey = key.join(':');
    const sessionChanged = Boolean(request.cursor) && sessionKey !== view.sessionKey;
    let after = !request.cursor ? this.#seq : run === this.#run && !sessionChanged ? +seq! : 0;

    const read = (): AgentEvent[] => {
      const found = (this.#logs.get(view.sessionKey) ?? []).filter(
        (l) =>
          l.seq > after &&
          wants(request.types, l.event.type) &&
          eventVisible(l.event, view, l.playerCar),
      );
      after = this.#seq;
      return found.map((l) => l.formatted);
    };
    const answer = (events: AgentEvent[]): WaitAnswer => ({
      events,
      cursor: `${this.#run}:${after}:${view.sessionKey}`,
      ...(sessionChanged ? { sessionChanged: true as const } : {}),
    });

    const first = read();
    if (first.length || sessionChanged || request.signal?.aborted) return answer(first);

    return new Promise((resolve) => {
      const done = (events: AgentEvent[]) => {
        clearTimeout(timer);
        this.#waiters.delete(check);
        request.signal?.removeEventListener('abort', end);
        if (this.#byToken.get(request.tokenId) === end) this.#byToken.delete(request.tokenId);
        resolve(answer(events));
      };
      const check = () => {
        const events = read();
        if (events.length) done(events);
      };
      const end = () => done([]);
      const timer = setTimeout(end, Math.min(request.seconds, WAIT_MAX_SECONDS) * 1000);
      this.#waiters.add(check);
      this.#byToken.set(request.tokenId, end);
      request.signal?.addEventListener('abort', end, { once: true });
    });
  }

  release(tokenId: number): void {
    this.#byToken.get(tokenId)?.();
  }

  stop(): void {
    this.#off();
    for (const end of [...this.#byToken.values()]) end();
  }

  #add(event: RaceEvent): void {
    if (!isOffered(event.type)) return;
    const cars = this.deps.carsOf(event.sessionId);
    const log = this.#logs.get(event.sessionId) ?? [];
    log.push({
      seq: ++this.#seq,
      event,
      formatted: formatEvent(event, cars),
      playerCar: cars.playerCar,
    });
    if (log.length > LOG_LENGTH) log.shift();
    this.#logs.set(event.sessionId, log);
    if (this.#logs.size > LOG_SESSIONS) this.#logs.delete(this.#logs.keys().next().value!);
    for (const check of [...this.#waiters]) check();
  }
}
