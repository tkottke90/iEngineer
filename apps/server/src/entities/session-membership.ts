import type { SessionEvent } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { Redis } from 'ioredis';
import type { OccupancyRecord, UserSessionRecord } from '../types/persist-records.js';
import type { ClientRegistry } from './client-registry.js';

const MAX_LOAD_RETRY_MS = 60_000;
/** How long an ended session's membership hash is kept. */
export const ENDED_MEMBERS_TTL_S = 3600;
/** The car stored for a member whose car is not known. */
const NO_CAR = -1;

export interface LiveSession {
  key: string;
  /** The key's session part (`<sub_session_id>`, `s<session_id>` or `local-<clientId>-<ts>`). */
  base: string;
}

/** A user's live session and car (`carIdx` null for a member whose car is unknown). */
export interface LiveView {
  sessionKey: string;
  carIdx: number | null;
}

export interface SessionMembershipDeps {
  redis: Pick<Redis, 'hsetnx' | 'hget' | 'hdel' | 'expire' | 'publish'>;
  keyPrefix: string;
  owners: Pick<ClientRegistry, 'ownerOf'>;
  /** Persistence sink for new bindings; must not block (PersistenceQueue.enqueue). */
  persist: (record: UserSessionRecord) => void;
  /** The live sessions, oldest first (`app.sessions`). */
  liveSessions: () => LiveSession[];
  /** Every user's linked iRacing account, for the index. */
  iracingAccounts: () => Promise<{ userId: number; iracingId: string }[]>;
  logger: NamespacedLogger;
}

/** A live session from its key: the base is everything before the last `:` (`<base>:<SessionNum>`). */
export function liveSessionOf(key: string | null): LiveSession | null {
  if (!key) return null;
  const i = key.lastIndexOf(':');
  return { key, base: i > 0 ? key.slice(0, i) : key };
}

/** A real session's base, shared by every client in it; null for an offline session, which only its own client has. */
export function sharedBase(event: SessionEvent): string | null {
  if (event.sub_session_id && event.sub_session_id > 0) return String(event.sub_session_id);
  if (event.session_id && event.session_id > 0) return `s${event.session_id}`;
  return null;
}

/** A user joined a live session: by their client or their iRacing ID (Docs/Specs/discord-core.md §3). */
export interface SessionJoined {
  sessionKey: string;
  userId: number;
  /** Their car, when known. */
  carIdx: number | null;
}

export type JoinedListener = (joined: SessionJoined) => void;

interface ClientState {
  /** The session base the client is in (the router's context), offline ones included. */
  base: string | null;
  car: number | null;
}

/**
 * Who is bound to each live session (Docs/Specs/session-bindings.md §2, Docs/Specs/concurrent-sessions.md §2), kept in
 * Redis as `<prefix>:session-members:<sessionKey>` (`userId → car`). A user joins by client (an owned client in the
 * session) or by iRacing ID (a linked account occupying a car). Each new binding is also persisted to `user_sessions`.
 * A user's live view is their oldest live session. Nothing here touches PostgreSQL, and a Redis failure is logged,
 * never thrown, so the live path never waits or breaks.
 */
export class SessionMembership {
  readonly #clients = new Map<string, ClientState>();
  /** Each live session's current occupants: session key → car → driver id. */
  readonly #occupants = new Map<string, Map<number, string | null>>();
  /** iRacing customer id → user id, for linked accounts. */
  readonly #index = new Map<string, number>();
  /** `<sessionKey>|<userId>|<source>` already persisted. */
  readonly #persisted = new Set<string>();
  /** `<sessionKey>|<userId>` already announced to `onJoined` listeners. */
  readonly #announced = new Set<string>();
  readonly #joinedListeners = new Set<JoinedListener>();
  private loadTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(private readonly deps: SessionMembershipDeps) {}

  /** Loads the iRacing index, retrying with backoff while PostgreSQL is down. Until then nobody joins by iRacing ID. */
  async start(attempt = 0): Promise<void> {
    if (this.stopped) return;
    try {
      const accounts = await this.deps.iracingAccounts();
      for (const { userId, iracingId } of accounts) this.#index.set(iracingId, userId);
    } catch (err) {
      if (this.stopped) return;
      const retryMs = Math.min(MAX_LOAD_RETRY_MS, 2_000 * 2 ** attempt);
      this.deps.logger.warn('Loading iRacing accounts failed; retrying', {
        error: String(err),
        retryMs,
      });
      this.loadTimer = setTimeout(() => void this.start(attempt + 1), retryMs);
      this.loadTimer.unref?.();
      return;
    }
    this.deps.logger.info('iRacing accounts loaded', { accounts: this.#index.size });
  }

  stop(): void {
    this.stopped = true;
    if (this.loadTimer) clearTimeout(this.loadTimer);
  }

  /** The members hash of a session. */
  keyOf(sessionKey: string): string {
    return `${this.deps.keyPrefix}:session-members:${sessionKey}`;
  }

  /**
   * The user's live view: their car in the oldest live session they are bound to, or null. A user bound to several
   * keeps the oldest until it ends. Throws when Redis cannot answer.
   */
  async liveViewOf(userId: number): Promise<LiveView | null> {
    for (const session of this.deps.liveSessions()) {
      const car = await this.deps.redis.hget(this.keyOf(session.key), String(userId));
      if (car === null) continue;
      const carIdx = Number(car);
      return { sessionKey: session.key, carIdx: carIdx < 0 ? null : carIdx };
    }
    return null;
  }

  /**
   * The clients in a car of a live session: those whose player car it is and that are in the session (its base).
   * A client with no known car is in no car.
   */
  clientsIn(sessionKey: string, carIdx: number | null): string[] {
    const session = this.liveSession(sessionKey);
    if (!session || carIdx === null) return [];
    return [...this.#clients]
      .filter(([, state]) => state.car === carIdx && this.inSession(state, session))
      .map(([id]) => id);
  }

  /** The session base and car a client last reported; null while it is in neither. */
  whereIs(clientId: string): { base: string; carIdx: number } | null {
    const state = this.#clients.get(clientId);
    return state?.base && state.car !== null ? { base: state.base, carIdx: state.car } : null;
  }

  /** Every client's session event, with the session base the router put it in (null: none, e.g. over the cap). */
  async onClientEvent(clientId: string, event: SessionEvent, base: string | null): Promise<void> {
    if (!event.active) {
      this.#clients.delete(clientId);
      return;
    }
    this.#clients.set(clientId, { base, car: event.player_car_idx ?? null });
    await this.joinClient(clientId);
  }

  /** A session opened (after its context set its key): every client in its base joins. */
  async onSessionStarted(sessionKey: string): Promise<void> {
    this.#occupants.set(sessionKey, new Map());
    await Promise.all([...this.#clients.keys()].map((id) => this.joinClient(id, sessionKey)));
  }

  /**
   * Tells `listener` when a user joins a live session by their client or their iRacing ID: once per user per session
   * while it is live (a binding by schedule is not a join). Listeners run on the live path: they must return at once
   * and queue their own work. Returns an unsubscribe.
   */
  onJoined(listener: JoinedListener): () => void {
    this.#joinedListeners.add(listener);
    return () => this.#joinedListeners.delete(listener);
  }

  /** A session closed: its hash expires. */
  async onSessionEnded(sessionKey: string): Promise<void> {
    this.#occupants.delete(sessionKey);
    for (const once of this.#persisted)
      if (once.startsWith(`${sessionKey}|`)) this.#persisted.delete(once);
    for (const once of this.#announced)
      if (once.startsWith(`${sessionKey}|`)) this.#announced.delete(once);
    try {
      await this.deps.redis.expire(this.keyOf(sessionKey), ENDED_MEMBERS_TTL_S);
    } catch (err) {
      this.deps.logger.warn('Expiring session members failed', { sessionKey, error: String(err) });
    }
  }

  /** A car's occupant changed in a live session (`AnalysisPipeline.persistCarRecord`): a linked driver joins. */
  async onOccupancy(r: OccupancyRecord): Promise<void> {
    if (!this.liveSession(r.sessionKey)) return;
    let occupants = this.#occupants.get(r.sessionKey);
    if (!occupants) {
      occupants = new Map();
      this.#occupants.set(r.sessionKey, occupants);
    }
    if (r.endedAt !== null) {
      if (occupants.get(r.carIdx) === r.driverId) occupants.delete(r.carIdx);
      return;
    }
    occupants.set(r.carIdx, r.driverId);
    const userId = r.driverId === null ? undefined : this.#index.get(r.driverId);
    if (userId !== undefined) await this.join(r.sessionKey, userId, r.carIdx, 'iracing_id');
  }

  /**
   * A user's linked account changed, after the database committed it. The index follows; in each live session the
   * hash gains the user when `after` is driving there, and loses them when `before` was all that bound them there.
   */
  async onIracingChange(
    userId: number,
    before: string | null,
    after: string | null,
  ): Promise<void> {
    if (before && this.#index.get(before) === userId) this.#index.delete(before);
    if (after) this.#index.set(after, userId);

    for (const session of this.deps.liveSessions()) {
      const occupants = this.#occupants.get(session.key);
      const carOf = (id: string | null) =>
        id === null || !occupants
          ? undefined
          : [...occupants].find(([, driver]) => driver === id)?.[0];

      const gained = carOf(after);
      if (gained !== undefined) {
        await this.join(session.key, userId, gained, 'iracing_id');
        continue;
      }
      if (carOf(before) === undefined || this.hasClientIn(userId, session)) continue;
      try {
        await this.deps.redis.hdel(this.keyOf(session.key), String(userId));
        await this.publishChanged(session.key, userId);
      } catch (err) {
        this.deps.logger.warn('Removing a session member failed', { userId, error: String(err) });
      }
    }
  }

  /**
   * A user cleared their iRacing account (Docs/Specs/preferences.md §1): new sessions with it stop binding them, and
   * the sessions it already bound, a live one included, stay theirs.
   */
  forgetIracing(userId: number, before: string | null): void {
    if (before && this.#index.get(before) === userId) this.#index.delete(before);
  }

  /** The live sessions the user is bound to, oldest first: what the owner may link a schedule to (AS3). */
  async liveKeysOf(userId: number): Promise<string[]> {
    const keys: string[] = [];
    for (const session of this.deps.liveSessions()) {
      const car = await this.deps.redis.hget(this.keyOf(session.key), String(userId));
      if (car !== null) keys.push(session.key);
    }
    return keys;
  }

  /**
   * Binds a member of a schedule linked to this session (Docs/Specs/schedule-session-link.md §2, AS4). The binder keeps
   * the `user_sessions` rows itself; this adds the user to the live hash, so their sockets move to the session.
   */
  async joinSchedule(sessionKey: string, userId: number, carIdx: number | null): Promise<void> {
    await this.join(sessionKey, userId, carIdx, 'schedule');
  }

  /**
   * A schedule stopped binding the user to this session. They leave the live hash only when nothing else binds them:
   * an owned client in the session, or their linked account driving in it.
   */
  async release(sessionKey: string, userId: number): Promise<void> {
    this.#persisted.delete(`${sessionKey}|${userId}|schedule`);
    const session = this.liveSession(sessionKey);
    if (!session || this.hasClientIn(userId, session)) return;
    const occupants = this.#occupants.get(sessionKey);
    const driving = [...(occupants?.values() ?? [])].some(
      (driver) => driver !== null && this.#index.get(driver) === userId,
    );
    if (driving) return;
    try {
      await this.deps.redis.hdel(this.keyOf(sessionKey), String(userId));
      await this.publishChanged(sessionKey, userId);
    } catch (err) {
      this.deps.logger.warn('Removing a session member failed', { userId, error: String(err) });
    }
  }

  /** Tells every server that a user joined or left a session (`LiveViewers` re-checks their sockets). */
  private async publishChanged(sessionKey: string, userId: number): Promise<void> {
    await this.deps.redis.publish(
      `${this.deps.keyPrefix}:session-members:changed`,
      JSON.stringify({ sessionKey, userId }),
    );
  }

  private liveSession(sessionKey: string): LiveSession | null {
    return this.deps.liveSessions().find((s) => s.key === sessionKey) ?? null;
  }

  private hasClientIn(userId: number, session: LiveSession): boolean {
    for (const [id, state] of this.#clients) {
      if (this.deps.owners.ownerOf(id) === userId && this.inSession(state, session)) return true;
    }
    return false;
  }

  /** A client is in a session when the router put it in that session's base. */
  private inSession(state: ClientState, session: LiveSession): boolean {
    return state.base !== null && state.base === session.base;
  }

  /** Binds a client's owner to the live session the client is in (or only to `onlyKey`). */
  private async joinClient(clientId: string, onlyKey?: string): Promise<void> {
    const state = this.#clients.get(clientId);
    const owner = this.deps.owners.ownerOf(clientId);
    if (!state || owner === null) return;
    for (const session of this.deps.liveSessions()) {
      if (onlyKey !== undefined && session.key !== onlyKey) continue;
      if (this.inSession(state, session)) await this.join(session.key, owner, state.car, 'client');
    }
  }

  private async join(
    sessionKey: string,
    userId: number,
    car: number | null,
    source: UserSessionRecord['source'],
  ): Promise<void> {
    try {
      const added = await this.deps.redis.hsetnx(
        this.keyOf(sessionKey),
        String(userId),
        String(car ?? NO_CAR),
      );
      // A new member's open sockets move to their view at once (Docs/Specs/live-views.md §1).
      if (added === 1) await this.publishChanged(sessionKey, userId);
    } catch (err) {
      this.deps.logger.warn('Adding a session member failed', {
        sessionKey,
        userId,
        error: String(err),
      });
    }
    if (source !== 'schedule') this.announce({ sessionKey, userId, carIdx: car });
    const once = `${sessionKey}|${userId}|${source}`;
    if (this.#persisted.has(once)) return;
    this.#persisted.add(once);
    this.deps.persist({ kind: 'user_session', sessionKey, userId, source, carIdx: car });
  }

  private announce(joined: SessionJoined): void {
    const once = `${joined.sessionKey}|${joined.userId}`;
    if (this.#announced.has(once)) return;
    this.#announced.add(once);
    for (const listener of this.#joinedListeners) {
      try {
        listener(joined);
      } catch (err) {
        this.deps.logger.warn('A session-joined listener failed', {
          sessionKey: joined.sessionKey,
          error: String(err),
        });
      }
    }
  }
}
