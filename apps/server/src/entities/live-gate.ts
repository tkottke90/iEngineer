import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { Request, RequestHandler } from 'express';
import type { Redis } from 'ioredis';
import type { WebSocket } from 'ws';
import { WebSocketEventMessageSchema, type WebsocketEvent } from '../types/websockets.js';
import type { ChannelHub } from './channel-hub.js';
import type { SessionMembership } from './session-membership.js';
import { isAdmin, type Viewer } from './session-access.js';

/** The live channels race control subscribes to; all of them show the live player car. */
export const LIVE_CHANNELS = ['dashboard', 'race', 'events'] as const;
export type LiveChannel = (typeof LIVE_CHANNELS)[number];

export const NOT_BOUND = 'system:error:not_bound';

export interface LiveGateDeps {
  config: Pick<ConfigManager, 'getSection'>;
  membership: Pick<SessionMembership, 'liveCarOf'>;
  /** The live session's player car, the one race control shows. */
  playerCar: () => number | null;
  channels: Pick<ChannelHub, 'unsubscribe'>;
  /** A connection of its own, for `<prefix>:session-members:changed`. */
  subscriber: Pick<Redis, 'on' | 'subscribe'>;
  keyPrefix: string;
  logger: NamespacedLogger;
}

/** The refusal a live subscribe answers, naming its channel so the browser knows which feed it ends. */
export function notBound(channel: LiveChannel): WebsocketEvent {
  return { type: NOT_BOUND, message: 'No live session for you', details: { channel } };
}

/**
 * Who may watch the live session (Docs/Specs/session-bindings.md §5): an admin, or a member bound to its player car,
 * the one car race control shows until per-viewer feeds exist. Remembers each watcher's sockets so a user who loses
 * their binding is removed from the live channels at once.
 */
export class LiveGate {
  readonly #watchers = new Map<number, { user: Viewer; sockets: Set<WebSocket> }>();

  constructor(private readonly deps: LiveGateDeps) {}

  async canWatch(user: Viewer | undefined): Promise<boolean> {
    if (!user) return false;
    if (isAdmin(user, this.deps.config)) return true;
    const player = this.deps.playerCar();
    if (player === null) return false;
    const car = await this.deps.membership.liveCarOf(user.id).catch((err: unknown) => {
      // Fails closed: without Redis only admins watch.
      this.deps.logger.warn('Checking live membership failed', {
        userId: user.id,
        error: String(err),
      });
      return null;
    });
    return car === player;
  }

  /** Remembers a watcher's socket until it closes. */
  track(user: Viewer, ws: WebSocket): void {
    let watcher = this.#watchers.get(user.id);
    if (!watcher) {
      watcher = { user, sockets: new Set() };
      this.#watchers.set(user.id, watcher);
    }
    if (watcher.sockets.has(ws)) return;
    watcher.sockets.add(ws);
    ws.once('close', () => {
      const current = this.#watchers.get(user.id);
      current?.sockets.delete(ws);
      if (current && current.sockets.size === 0) this.#watchers.delete(user.id);
    });
  }

  /** Listens for members leaving the live session. */
  async start(): Promise<void> {
    const channel = `${this.deps.keyPrefix}:session-members:changed`;
    this.deps.subscriber.on('message', (ch: string, message: string) => {
      if (ch !== channel) return;
      try {
        const { userId } = JSON.parse(message) as { userId: number };
        void this.onRemoved(userId);
      } catch {
        this.deps.logger.warn('Ignoring a malformed session-members message', { message });
      }
    });
    await this.deps.subscriber.subscribe(channel);
  }

  /** A member left: unless they may still watch, their sockets leave the live channels and are told why. */
  async onRemoved(userId: number): Promise<void> {
    const watcher = this.#watchers.get(userId);
    if (!watcher || (await this.canWatch(watcher.user))) return;
    this.#watchers.delete(userId);
    for (const ws of watcher.sockets) {
      for (const channel of LIVE_CHANNELS) {
        this.deps.channels.unsubscribe(channel, ws);
        ws.send(WebSocketEventMessageSchema.encode(notBound(channel)));
      }
    }
  }
}

/** REST twin of the socket check: anyone who may not watch the live session gets 404, as if there were none. */
export function createRequireLive(
  gateOf: (req: Request) => Pick<LiveGate, 'canWatch'> = (req) => req.app.liveGate,
): RequestHandler {
  return (req, res, next) => {
    gateOf(req)
      .canWatch(req.user as Viewer | undefined)
      .then((ok) => (ok ? next() : void res.status(404).json({ message: 'No live session' })))
      .catch(next);
  };
}
