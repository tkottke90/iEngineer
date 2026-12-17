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
  /** The key's session part (`<sub_session_id>`, `s<session_id>` or `local-<ts>`). */
  base: string;
}

export interface SessionMembershipDeps {
  redis: Pick<Redis, 'hsetnx' | 'hget' | 'hdel' | 'expire' | 'publish'>;
  keyPrefix: string;
  owners: Pick<ClientRegistry, 'ownerOf'>;
  /** Persistence sink for new bindings; must not block (PersistenceQueue.enqueue). */
  persist: (record: UserSessionRecord) => void;
  /** The live session, if any. */
  live: () => LiveSession | null;
  /** Every user's linked iRacing account, for the index. */
  iracingAccounts: () => Promise<{ userId: number; iracingId: string }[]>;
  logger: NamespacedLogger;
}

/** The live session from the pipeline's key: the base is everything before the last `:` (`<base>:<SessionNum>`). */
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

interface ClientState {
  base: string | null;
  car: number | null;
  accepted: boolean;
}

/**
 * Who is bound to the live session (Docs/Specs/session-bindings.md §2), kept in Redis as
 * `<prefix>:session-members:<sessionKey>` (`userId → car`). A user joins by client (an owned client in the session) or
 * by iRacing ID (a linked account occupying a car). Each new binding is also persisted to `user_sessions`. Nothing
 * here touches PostgreSQL, and a Redis failure is logged, never thrown, so the live path never waits or breaks.
 */
export class SessionMembership {
  readonly #clients = new Map<string, ClientState>();
  /** The live session's current occupants: car → driver id. */
  readonly #occupants = new Map<number, string | null>();
  /** iRacing customer id → user id, for linked accounts. */
  readonly #index = new Map<string, number>();
  /** `<sessionKey>|<userId>|<source>` already persisted. */
  readonly #persisted = new Set<string>();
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

  /** The user's car in the live session (-1 for a member whose car is unknown), or null when not a member. */
  async liveCarOf(userId: number): Promise<number | null> {
    const live = this.deps.live();
    if (!live) return null;
    const car = await this.deps.redis.hget(this.keyOf(live.key), String(userId));
    return car === null ? null : Number(car);
  }

  /**
   * The clients in a car of the live session: those whose player car it is and that drive the session or share its
   * real base (Docs/Specs/live-views.md §3). A client with no known car is in no car.
   */
  clientsIn(carIdx: number | null): string[] {
    const live = this.deps.live();
    if (!live || carIdx === null) return [];
    return [...this.#clients]
      .filter(([, state]) => state.car === carIdx && this.inLive(state, live))
      .map(([id]) => id);
  }

  /** Every client's session event, accepted or only recorded (`TelemetryIngest.sessionEvent`). */
  async onClientEvent(clientId: string, event: SessionEvent, accepted: boolean): Promise<void> {
    if (!event.active) {
      this.#clients.delete(clientId);
      return;
    }
    this.#clients.set(clientId, {
      base: sharedBase(event),
      car: event.player_car_idx ?? null,
      accepted,
    });
    await this.joinClient(clientId);
  }

  /** A session opened (after the pipeline set its key): its accepted client and every client with its base join. */
  async onSessionStarted(acceptedClient: string | null): Promise<void> {
    this.#occupants.clear();
    for (const [id, state] of this.#clients) state.accepted = id === acceptedClient;
    await Promise.all([...this.#clients.keys()].map((id) => this.joinClient(id)));
  }

  /** A session closed: its hash expires, and new members go to the next session's key. */
  async onSessionEnded(sessionKey: string): Promise<void> {
    this.#occupants.clear();
    for (const once of this.#persisted)
      if (once.startsWith(`${sessionKey}|`)) this.#persisted.delete(once);
    try {
      await this.deps.redis.expire(this.keyOf(sessionKey), ENDED_MEMBERS_TTL_S);
    } catch (err) {
      this.deps.logger.warn('Expiring session members failed', { sessionKey, error: String(err) });
    }
  }

  /** A car's occupant changed (`AnalysisPipeline.persistCarRecord`): a linked driver joins with that car. */
  async onOccupancy(r: OccupancyRecord): Promise<void> {
    const live = this.deps.live();
    if (!live || r.sessionKey !== live.key) return;
    if (r.endedAt !== null) {
      if (this.#occupants.get(r.carIdx) === r.driverId) this.#occupants.delete(r.carIdx);
      return;
    }
    this.#occupants.set(r.carIdx, r.driverId);
    const userId = r.driverId === null ? undefined : this.#index.get(r.driverId);
    if (userId !== undefined) await this.join(live.key, userId, r.carIdx, 'iracing_id');
  }

  /**
   * A user's linked account changed, after the database committed it. The index follows; the live hash gains the user
   * when `after` is driving, and loses them when `before` was all that bound them.
   */
  async onIracingChange(
    userId: number,
    before: string | null,
    after: string | null,
  ): Promise<void> {
    if (before && this.#index.get(before) === userId) this.#index.delete(before);
    if (after) this.#index.set(after, userId);

    const live = this.deps.live();
    if (!live) return;
    const carOf = (id: string | null) =>
      id === null ? undefined : [...this.#occupants].find(([, driver]) => driver === id)?.[0];

    const gained = carOf(after);
    if (gained !== undefined) {
      await this.join(live.key, userId, gained, 'iracing_id');
      return;
    }
    if (carOf(before) === undefined || this.hasClientIn(userId, live)) return;
    try {
      await this.deps.redis.hdel(this.keyOf(live.key), String(userId));
      await this.publishChanged(live.key, userId);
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

  private hasClientIn(userId: number, live: LiveSession): boolean {
    for (const [id, state] of this.#clients) {
      if (this.deps.owners.ownerOf(id) === userId && this.inLive(state, live)) return true;
    }
    return false;
  }

  /** A client is in the live session when it drives it, or shares its real base (an offline base is never shared). */
  private inLive(state: ClientState, live: LiveSession): boolean {
    return state.accepted || (state.base !== null && state.base === live.base);
  }

  private async joinClient(clientId: string): Promise<void> {
    const live = this.deps.live();
    const state = this.#clients.get(clientId);
    const owner = this.deps.owners.ownerOf(clientId);
    if (!live || !state || owner === null || !this.inLive(state, live)) return;
    await this.join(live.key, owner, state.car, 'client');
  }

  private async join(
    sessionKey: string,
    userId: number,
    car: number | null,
    source: UserSessionRecord['source'],
  ): Promise<void> {
    try {
      const added = await this.deps.redis.hsetnx(this.keyOf(sessionKey), String(userId), String(car ?? NO_CAR));
      // A new member's open sockets move to their view at once (Docs/Specs/live-views.md §1).
      if (added === 1) await this.publishChanged(sessionKey, userId);
    } catch (err) {
      this.deps.logger.warn('Adding a session member failed', {
        sessionKey,
        userId,
        error: String(err),
      });
    }
    const once = `${sessionKey}|${userId}|${source}`;
    if (this.#persisted.has(once)) return;
    this.#persisted.add(once);
    this.deps.persist({ kind: 'user_session', sessionKey, userId, source, carIdx: car });
  }
}
