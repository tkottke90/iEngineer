import { isConnectionEvent, isSessionEvent, type SessionEvent } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { IracingLinker } from './iracing-linker.js';
import type { SessionContext } from './session-context.js';
import type { SessionMembership } from './session-membership.js';
import type { SessionRegistry } from './session-registry.js';
import { sessionBaseOf } from './session-tracker.js';
import type { StreamHandlers } from './stream-consumer.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../utils/telemetry-decode.utils.js';

/** Stands in for a client that predates `_client` / `client_id`. */
export const LEGACY_CLIENT = 'legacy';
/** A session whose entries fail this many times in a row is closed (quarantined). */
export const QUARANTINE_AFTER = 50;

export interface SessionRouterDeps {
  registry: SessionRegistry;
  logger: NamespacedLogger;
  now?: () => number;
  linker?: Pick<IracingLinker, 'seen'>;
  membership?: Pick<SessionMembership, 'onClientEvent'>;
  /**
   * Whether a client of this version (`_client_version` on its telemetry; null when it sends none) may feed the
   * server. Unset accepts everyone (Docs/Specs/release-deployment.md §2).
   */
  compatibleVersion?: (version: string | null) => boolean;
}

/** A client the router is refusing: the version it sends and how many entries were dropped. */
export interface RefusedClient {
  version: string | null;
  dropped: number;
}

/**
 * Turns stream entries into session input (Docs/Specs/concurrent-sessions.md §1). Each entry is decoded once and
 * recorded as its client's latest. A client's active session event puts it in the context for its session base,
 * opening one up to the cap; all its entries then go to that context, which decides what each does
 * (Docs/Specs/per-car-analysis.md §1). A failing context never reaches another. The 60 Hz path is a decode, a map
 * write and the context's work for that frame.
 */
export class SessionRouter implements StreamHandlers {
  readonly #now: () => number;
  /** The context each client is in, by its latest active session event. */
  readonly #clientContext = new Map<string, SessionContext>();
  /** Bases refused by the cap, warned about once each. */
  readonly #overCap = new Set<string>();
  /** Clients whose telemetry named an incompatible version; their events are dropped too. */
  readonly #refused = new Map<string, RefusedClient>();

  constructor(private readonly deps: SessionRouterDeps) {
    this.#now = deps.now ?? Date.now;
    deps.registry.onClosed((context) => {
      for (const [clientId, c] of this.#clientContext)
        if (c === context) this.#clientContext.delete(clientId);
    });
  }

  /** The clients being refused for their version, for the dashboard and the logs. */
  refusedClients(): ReadonlyMap<string, RefusedClient> {
    return this.#refused;
  }

  /**
   * Telemetry carries the client's version, so it decides; a client's events (which carry none) follow the verdict of
   * its latest frame. A client that is refused is not recorded at all, so it can never become the field client.
   */
  private admit(clientId: string, raw: Record<string, unknown>): boolean {
    const version = typeof raw._client_version === 'string' ? raw._client_version : null;
    if (!this.deps.compatibleVersion || this.deps.compatibleVersion(version)) {
      this.#refused.delete(clientId);
      return true;
    }
    const entry = this.#refused.get(clientId);
    if (entry) entry.dropped++;
    else {
      this.#refused.set(clientId, { version, dropped: 1 });
      this.deps.logger.warn('Refusing a client on an incompatible version', {
        clientId,
        clientVersion: version,
      });
    }
    return false;
  }

  live = async (payload: string): Promise<void> => {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = this.#now();
    const frame = toLiveFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;
    if (!this.admit(clientId, raw)) return;

    this.deps.registry.clients.record(
      clientId,
      { live: frame, liveReceivedAt: receivedAt },
      receivedAt,
    );
    const context = this.contextOf(clientId);
    if (!context) return;
    await this.run(context, () => context.live(clientId, frame, receivedAt));
  };

  session = async (payload: string): Promise<void> => {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = this.#now();
    const frame = toSessionFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;
    if (!this.admit(clientId, raw)) return;

    this.deps.registry.clients.record(
      clientId,
      { session: frame, sessionReceivedAt: receivedAt },
      receivedAt,
    );
    const context = this.contextOf(clientId);
    if (!context) return;
    await this.run(context, () => context.session(clientId, frame, receivedAt));
  };

  sessionEvent = async (payload: string): Promise<void> => {
    const event = parseJson(payload);
    if (!isSessionEvent(event)) {
      this.deps.logger.warn('Ignoring a malformed session event', {
        snippet: payload.slice(0, 200),
      });
      return;
    }
    const receivedAt = this.#now();
    const clientId = event.client_id || LEGACY_CLIENT;
    if (this.#refused.has(clientId)) return;

    this.deps.registry.clients.record(
      clientId,
      { sessionInfo: event.active ? event : null },
      receivedAt,
    );
    // Every client: any registered client can link its driver's iRacing account, and any registered client in a live
    // session binds its owner to it.
    void this.deps.linker?.seen(clientId, event);
    const context = this.contextFor(clientId, event);
    void this.deps.membership?.onClientEvent(clientId, event, context?.base ?? null);
    if (!context) return;
    await this.run(context, () => context.sessionEvent(clientId, event, receivedAt));
  };

  connectionEvent = async (payload: string): Promise<void> => {
    const event = parseJson(payload);
    if (!isConnectionEvent(event)) {
      this.deps.logger.warn('Ignoring a malformed connection event', {
        snippet: payload.slice(0, 200),
      });
      return;
    }
    const receivedAt = this.#now();
    const clientId = event.client_id || LEGACY_CLIENT;
    if (this.#refused.has(clientId)) return;

    this.deps.registry.clients.record(
      clientId,
      { iracingConnected: event.status === 'Connected' },
      receivedAt,
    );
    const context = this.contextOf(clientId);
    if (!context) return;
    await this.run(context, () => context.connectionEvent(clientId, event, receivedAt));
  };

  /** The context a client's frames go to: the one its latest active session event put it in. */
  private contextOf(clientId: string): SessionContext | null {
    return this.#clientContext.get(clientId) ?? null;
  }

  /**
   * The context a client's session event goes to. An inactive event goes to the client's current context. An active
   * one finds the context for its base, or opens one unless the cap is reached; a client that was in another session
   * has left it, which ends that session when it was its last client.
   */
  private contextFor(clientId: string, event: SessionEvent): SessionContext | null {
    const current = this.contextOf(clientId);
    if (!event.active) return current;

    const { registry, logger } = this.deps;
    const base = sessionBaseOf(event, clientId, current?.base ?? null);
    let context = registry.byBase(base);
    if (!context) {
      if (registry.full) {
        if (!this.#overCap.has(base)) {
          this.#overCap.add(base);
          logger.warn('A session is over the cap; recording its clients without analysis', {
            base,
            clientId,
            maxLiveSessions: registry.maxLive,
          });
        }
      } else {
        this.#overCap.delete(base);
        context = registry.open(base);
      }
    }
    if (current && current !== context) void this.run(current, () => current.leave(clientId));
    if (context) this.#clientContext.set(clientId, context);
    else this.#clientContext.delete(clientId);
    return context;
  }

  /**
   * Runs a context's handler, timing it. A failure is logged with the session and stays in its context; a context
   * that keeps failing is quarantined: ended if it can be, and closed.
   */
  private run(context: SessionContext, handle: () => Promise<void> | void): Promise<void> {
    const started = performance.now();
    const settle = (ok: boolean, err?: unknown) => {
      context.handlerMs += performance.now() - started;
      if (ok) {
        context.failures = 0;
        return;
      }
      context.failures += 1;
      this.deps.logger.warn('A session failed to handle an entry', {
        sessionKey: context.key,
        base: context.base,
        failures: context.failures,
        error: String(err),
      });
      if (context.failures >= QUARANTINE_AFTER) this.quarantine(context);
    };
    try {
      const result = handle();
      if (!result) {
        settle(true);
        return Promise.resolve();
      }
      return result.then(
        () => settle(true),
        (err: unknown) => settle(false, err),
      );
    } catch (err) {
      settle(false, err);
      return Promise.resolve();
    }
  }

  private quarantine(context: SessionContext): void {
    this.deps.logger.error('Quarantining a session that keeps failing', {
      sessionKey: context.key,
      base: context.base,
    });
    try {
      context.end();
    } catch {
      // Closing it is what matters.
    }
    this.deps.registry.close(context);
  }
}

function parseJson(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
