import {
  isConnectionEvent,
  isSessionEvent,
  type SessionEvent
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { IracingLinker } from './iracing-linker.js';
import type { SessionContext } from './session-context.js';
import type { SessionMembership } from './session-membership.js';
import type { SessionRegistry } from './session-registry.js';
import type { StreamHandlers } from './stream-consumer.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../utils/telemetry-decode.utils.js';

/** Stands in for a client that predates `_client` / `client_id`. */
export const LEGACY_CLIENT = 'legacy';

export interface SessionRouterDeps {
  registry: SessionRegistry;
  logger: NamespacedLogger;
  now?: () => number;
  linker?: Pick<IracingLinker, 'seen'>;
  membership?: Pick<SessionMembership, 'onClientEvent'>;
}

/**
 * Turns stream entries into session input (Docs/Specs/concurrent-sessions.md §1). Each entry is decoded once and
 * recorded as its client's latest; then the client's session context takes it if that client drives the session.
 * The 60 Hz path is a decode, a map write and the context's store write.
 */
export class SessionRouter implements StreamHandlers {
  readonly #now: () => number;

  constructor(private readonly deps: SessionRouterDeps) {
    this.#now = deps.now ?? Date.now;
  }

  live = async (payload: string): Promise<void> => {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = this.#now();
    const frame = toLiveFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;

    this.deps.registry.clients.record(clientId, { live: frame, liveReceivedAt: receivedAt }, receivedAt);
    const context = this.contextOf(clientId);
    if (!context?.accept(clientId, receivedAt)) return;
    await context.live(frame, receivedAt);
  };

  session = async (payload: string): Promise<void> => {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = this.#now();
    const frame = toSessionFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;

    this.deps.registry.clients.record(clientId, { session: frame, sessionReceivedAt: receivedAt }, receivedAt);
    const context = this.contextOf(clientId);
    if (!context?.accept(clientId, receivedAt)) return;
    await context.session(frame, receivedAt);
  };

  sessionEvent = async (payload: string): Promise<void> => {
    const event = parseJson(payload);
    if (!isSessionEvent(event)) {
      this.deps.logger.warn('Ignoring a malformed session event', { snippet: payload.slice(0, 200) });
      return;
    }
    const receivedAt = this.#now();
    const clientId = event.client_id || LEGACY_CLIENT;

    this.deps.registry.clients.record(clientId, { sessionInfo: event.active ? event : null }, receivedAt);
    // Every client, driving or only recorded: any registered client can link its driver's iRacing account, and any
    // registered client in a live session binds its owner to it.
    void this.deps.linker?.seen(clientId, event);
    const context = this.contextFor(clientId, event);
    const accepted = context?.accept(clientId, receivedAt) ?? false;
    void this.deps.membership?.onClientEvent(clientId, event, accepted);
    if (!context || !accepted) return;
    await context.sessionEvent(event, receivedAt);
  };

  connectionEvent = async (payload: string): Promise<void> => {
    const event = parseJson(payload);
    if (!isConnectionEvent(event)) {
      this.deps.logger.warn('Ignoring a malformed connection event', { snippet: payload.slice(0, 200) });
      return;
    }
    const receivedAt = this.#now();
    const clientId = event.client_id || LEGACY_CLIENT;

    this.deps.registry.clients.record(clientId, { iracingConnected: event.status === 'Connected' }, receivedAt);
    const context = this.contextOf(clientId);
    if (!context?.accept(clientId, receivedAt)) return;
    await context.connectionEvent(event, receivedAt);
  };

  /** The context a client's frames go to. */
  private contextOf(_clientId: string): SessionContext | null {
    return this.deps.registry.oldest();
  }

  /** The context a client's session event goes to. */
  private contextFor(clientId: string, _event: SessionEvent): SessionContext | null {
    return this.contextOf(clientId);
  }
}

function parseJson(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
