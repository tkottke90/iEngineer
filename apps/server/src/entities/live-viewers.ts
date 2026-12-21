import type { LiveScope } from '@iracing-engineer/types';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { Redis } from 'ioredis';
import { WebSocket } from 'ws';
import { WebSocketEventMessageSchema, type WebsocketEvent } from '../types/websockets.js';
import { roomOf, sameView, type LiveFeed, type View } from '../utils/live-view.utils.js';
import type { ChannelHub } from './channel-hub.js';
import type { SessionMembership } from './session-membership.js';
import { isAdmin, type Viewer } from './session-access.js';

export const NOT_BOUND = 'system:error:not_bound';
/** How long a socket whose session ended waits to be bound to the next one before it is parked. */
export const SESSION_GRACE_MS = 5_000;

export interface LiveViewersDeps {
  config: Pick<ConfigManager, 'getSection'>;
  membership: Pick<SessionMembership, 'liveViewOf'>;
  /** Whether a session is live (has an open context). */
  isLive: (sessionKey: string) => boolean;
  /** A live session's player car: the one with car data. */
  playerCar: (sessionKey: string) => number | null;
  /** Whether a live session's field has this car, for an admin's pick. */
  hasCar: (sessionKey: string, carIdx: number) => boolean;
  channels: Pick<ChannelHub, 'subscribe' | 'unsubscribe'>;
  /** A connection of its own, for `<prefix>:session-members:changed`. */
  subscriber: Pick<Redis, 'on' | 'subscribe'>;
  keyPrefix: string;
  /** A feed's payload for a view: the subscribe reply and the `<feed>:reset` push. */
  snapshot: (feed: LiveFeed, view: View) => Promise<Record<string, unknown>>;
  logger: NamespacedLogger;
  graceMs?: number;
  /** The Live, linked schedules a user is on (L7); none when schedules are not wired. */
  liveSchedules?: (userId: number) => Promise<LiveSchedule[]>;
  /** The session a linked subsession is live in: its Race session if it has one, else its newest; null when none. */
  sessionOfBase?: (base: string) => string | null;
}

/** A Live schedule a viewer may choose (Docs/Specs/schedule-session-link.md §3). */
export interface LiveSchedule {
  id: number;
  name: string;
  sessionBase: string;
  carIdx: number | null;
}

/** What a socket's view is worked out to: the view, and the live schedules it chose from. */
interface Scope {
  view: View | null;
  schedules: { id: number; name: string }[];
  scheduleId: number | null;
}

interface Entry {
  user: Viewer;
  feeds: Set<LiveFeed>;
  scope: View | null;
  /** An admin's picked car, in the session it was picked in; null follows their own car. */
  pick: View | null;
  /** The schedule the socket chose with `live:schedule`; null follows the only one, or the oldest bound session. */
  schedulePick: number | null;
  schedules: { id: number; name: string }[];
  scheduleId: number | null;
  grace?: ReturnType<typeof setTimeout>;
}

/** The refusal a live subscribe answers, naming its feed so the browser knows which feed is parked. */
export function notBound(feed: LiveFeed): WebsocketEvent {
  return { type: NOT_BOUND, message: 'No live session for you', details: { channel: feed } };
}

/**
 * Who watches what (Docs/Specs/live-views.md §1, Docs/Specs/concurrent-sessions.md §2). Each signed-in socket on a live
 * feed has a view: the user's own live session (their oldest, from the members hashes) and their car, or none
 * (parked). An admin sees their own live session too, and may pick any car in it. Sockets sit in rooms named after
 * their view and are moved when bindings, sessions or the player car change, so the browser never chooses a room or
 * polls.
 */
export class LiveViewers {
  readonly #entries = new Map<WebSocket, Entry>();
  readonly #graceMs: number;

  constructor(private readonly deps: LiveViewersDeps) {
    this.#graceMs = deps.graceMs ?? SESSION_GRACE_MS;
  }

  /**
   * The user's view (Docs/Specs/schedule-session-link.md §3): the schedule they picked, else their only Live schedule,
   * else their oldest bound live session; with an admin's car pick in that session. Throws when Redis or PostgreSQL
   * cannot answer.
   */
  private async scopeOf(
    user: Viewer,
    pick: View | null,
    schedulePick: number | null = null,
  ): Promise<Scope> {
    const live = (await this.deps.liveSchedules?.(user.id)) ?? [];
    const running = live.flatMap((s) => {
      const sessionKey = this.deps.sessionOfBase?.(s.sessionBase) ?? null;
      return sessionKey === null ? [] : [{ ...s, sessionKey }];
    });
    const schedules = running.map((s) => ({ id: s.id, name: s.name }));
    const chosen =
      running.find((s) => s.id === schedulePick) ?? (running.length === 1 ? running[0] : null);
    const view: View | null = chosen
      ? { sessionKey: chosen.sessionKey, carIdx: chosen.carIdx }
      : await this.deps.membership.liveViewOf(user.id);
    const scope = (v: View | null): Scope => ({
      view: v,
      schedules,
      scheduleId: chosen?.id ?? null,
    });
    if (!view || !isAdmin(user, this.deps.config)) return scope(view);
    if (pick?.sessionKey === view.sessionKey) return scope(pick);
    return scope({
      sessionKey: view.sessionKey,
      carIdx: view.carIdx ?? this.deps.playerCar(view.sessionKey),
    });
  }

  /** The user's view for a REST read: null when not bound, and when Redis cannot answer (fails closed). */
  async viewFor(user: Viewer | undefined): Promise<View | null> {
    if (!user) return null;
    return (await this.#scopeFor(user))?.view ?? null;
  }

  /** The first scope of a socket or a REST read; null when it cannot be worked out (fails closed). */
  async #scopeFor(user: Viewer): Promise<Scope | null> {
    return this.scopeOf(user, null).catch((err: unknown) => {
      this.deps.logger.warn('Checking live membership failed', {
        userId: user.id,
        error: String(err),
      });
      return null;
    });
  }

  /** Adds a socket to a feed; answers its view, or null when it is parked. */
  async join(user: Viewer, ws: WebSocket, feed: LiveFeed): Promise<View | null> {
    let entry = this.#entries.get(ws);
    if (!entry) {
      const first = await this.#scopeFor(user);
      // Another feed's subscribe may have registered the socket meanwhile.
      entry = this.#entries.get(ws);
      if (!entry) {
        entry = {
          user,
          feeds: new Set(),
          scope: first?.view ?? null,
          pick: null,
          schedulePick: null,
          schedules: first?.schedules ?? [],
          scheduleId: first?.scheduleId ?? null,
        };
        this.#entries.set(ws, entry);
        ws.once('close', () => this.drop(ws));
        // The browser learns its first view (or that it is parked) before the subscribe reply.
        this.sendScope(ws, entry);
      }
    }
    entry.feeds.add(feed);
    if (entry.scope) this.deps.channels.subscribe(roomOf(feed, entry.scope), ws);
    return entry.scope;
  }

  /** Takes a socket off a feed; a socket on no feed is forgotten. */
  leave(ws: WebSocket, feed: LiveFeed): void {
    const entry = this.#entries.get(ws);
    if (!entry?.feeds.delete(feed)) return;
    if (entry.scope) this.deps.channels.unsubscribe(roomOf(feed, entry.scope), ws);
    if (entry.feeds.size === 0) this.drop(ws);
  }

  /** The socket's view, or null when it is parked or on no live feed. */
  viewOf(ws: WebSocket): View | null {
    return this.#entries.get(ws)?.scope ?? null;
  }

  /** The distinct views with a subscriber on a feed, so a feed builds once per view. */
  activeViews(feed: LiveFeed): View[] {
    const views = new Map<string, View>();
    for (const entry of this.#entries.values()) {
      if (entry.scope && entry.feeds.has(feed)) views.set(roomOf(feed, entry.scope), entry.scope);
    }
    return [...views.values()];
  }

  /** An admin picks the car their socket views, within their own live session. */
  async select(user: Viewer, ws: WebSocket, carIdx: number): Promise<WebsocketEvent | undefined> {
    if (!isAdmin(user, this.deps.config)) {
      return { type: 'system:error:forbidden', message: 'Only admins can pick a car' };
    }
    const entry = this.#entries.get(ws);
    if (!entry) {
      return { type: 'system:error:invalid-message', message: 'Subscribe to a live feed first' };
    }
    if (!entry.scope) {
      return { type: 'system:error:invalid-message', message: 'No live session for you' };
    }
    if (!this.deps.hasCar(entry.scope.sessionKey, carIdx)) {
      return { type: 'system:error:invalid-message', message: 'No such car in the live session' };
    }
    entry.pick = { sessionKey: entry.scope.sessionKey, carIdx };
    await this.recompute(ws, entry, false);
    return undefined;
  }

  /** A viewer picks which of their Live schedules the socket shows (L7). */
  async pickSchedule(
    user: Viewer,
    ws: WebSocket,
    scheduleId: number,
  ): Promise<WebsocketEvent | undefined> {
    const entry = this.#entries.get(ws);
    if (!entry) {
      return { type: 'system:error:invalid-message', message: 'Subscribe to a live feed first' };
    }
    let scope: Scope;
    try {
      scope = await this.scopeOf(user, null, scheduleId);
    } catch {
      return { type: 'system:error:invalid-message', message: 'Could not check your schedules' };
    }
    if (scope.scheduleId !== scheduleId) {
      return { type: 'system:error:forbidden', message: 'That is not one of your live schedules' };
    }
    entry.schedulePick = scheduleId;
    entry.pick = null;
    await this.recompute(ws, entry, false);
    return undefined;
  }

  /** Recomputes the views of one user's sockets. */
  async reconcile(userId: number): Promise<void> {
    await Promise.all(
      [...this.#entries]
        .filter(([, e]) => e.user.id === userId)
        .map(([ws, e]) => this.recompute(ws, e, false)),
    );
  }

  /** Recomputes every socket's view: the session or the player car changed. */
  async reconcileAll(): Promise<void> {
    await Promise.all([...this.#entries].map(([ws, e]) => this.recompute(ws, e, false)));
  }

  /** Listens for membership changes (joins and removals). */
  async start(): Promise<void> {
    const channel = `${this.deps.keyPrefix}:session-members:changed`;
    this.deps.subscriber.on('message', (ch: string, message: string) => {
      if (ch !== channel) return;
      try {
        const { userId } = JSON.parse(message) as { userId: number };
        void this.reconcile(userId);
      } catch {
        this.deps.logger.warn('Ignoring a malformed session-members message', { message });
      }
    });
    await this.deps.subscriber.subscribe(channel);
  }

  stop(): void {
    for (const entry of this.#entries.values()) clearTimeout(entry.grace);
  }

  private drop(ws: WebSocket): void {
    const entry = this.#entries.get(ws);
    if (!entry) return;
    clearTimeout(entry.grace);
    if (entry.scope)
      for (const feed of entry.feeds) this.deps.channels.unsubscribe(roomOf(feed, entry.scope), ws);
    this.#entries.delete(ws);
  }

  /**
   * Works out the socket's view again and applies it. A Redis failure keeps the current view. A socket that would be
   * parked only because its session ended waits `graceMs` for the next session first (`final` ends the wait).
   */
  private async recompute(ws: WebSocket, entry: Entry, final: boolean): Promise<void> {
    let scope: Scope;
    try {
      scope = await this.scopeOf(entry.user, entry.pick, entry.schedulePick);
    } catch (err) {
      this.deps.logger.warn('Checking live membership failed; keeping the view', {
        userId: entry.user.id,
        error: String(err),
      });
      return;
    }
    if (this.#entries.get(ws) !== entry) return;
    const next = scope.view;
    const listed =
      JSON.stringify([entry.schedules, entry.scheduleId]) !==
      JSON.stringify([scope.schedules, scope.scheduleId]);
    entry.schedules = scope.schedules;
    entry.scheduleId = scope.scheduleId;

    const sessionEnded = entry.scope !== null && !this.deps.isLive(entry.scope.sessionKey);
    if (next === null && sessionEnded && !final) {
      if (!entry.grace) {
        entry.grace = setTimeout(() => {
          entry.grace = undefined;
          void this.recompute(ws, entry, true);
        }, this.#graceMs);
        entry.grace.unref?.();
      }
      return;
    }
    clearTimeout(entry.grace);
    entry.grace = undefined;
    // The same view with a changed list of schedules still tells the browser, so its picker follows.
    if (sameView(entry.scope, next) && listed) this.sendScope(ws, entry);
    await this.apply(ws, entry, next);
  }

  /** Moves the socket to its new view's rooms and tells it: `live:scope`, then a reset (or refusal) per feed. */
  private async apply(ws: WebSocket, entry: Entry, next: View | null): Promise<void> {
    if (sameView(entry.scope, next)) return;
    for (const feed of entry.feeds) {
      if (entry.scope) this.deps.channels.unsubscribe(roomOf(feed, entry.scope), ws);
      if (next) this.deps.channels.subscribe(roomOf(feed, next), ws);
    }
    entry.scope = next;

    this.sendScope(ws, entry);
    for (const feed of entry.feeds) {
      if (!next) {
        this.send(ws, notBound(feed));
        continue;
      }
      try {
        this.send(ws, { type: `${feed}:reset`, details: await this.deps.snapshot(feed, next) });
      } catch (err) {
        this.deps.logger.warn('Building a live view failed', {
          feed,
          sessionKey: next.sessionKey,
          carIdx: next.carIdx,
          error: String(err),
        });
      }
    }
  }

  private sendScope(ws: WebSocket, entry: Entry): void {
    const scope: LiveScope | null = entry.scope
      ? { ...entry.scope, isAdmin: isAdmin(entry.user, this.deps.config) }
      : null;
    this.send(ws, {
      type: 'live:scope',
      details: { scope, schedules: entry.schedules, scheduleId: entry.scheduleId },
    });
  }

  private send(ws: WebSocket, event: WebsocketEvent): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(WebSocketEventMessageSchema.encode(event));
  }
}
