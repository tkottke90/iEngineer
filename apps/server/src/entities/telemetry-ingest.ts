import {
  isConnectionEvent,
  isSessionEvent,
  type ConnectionEvent,
  type LiveFrame,
  type SessionEvent,
  type SessionFrame
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { TelemetryStore } from './telemetry-store.js';
import type { IracingLinker } from './iracing-linker.js';
import type { SessionMembership } from './session-membership.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../utils/telemetry-decode.utils.js';

/** Stands in for a client that predates `_client` / `client_id`. */
export const LEGACY_CLIENT = 'legacy';
/** An accepted client silent for this long gives way to the next one that sends. */
export const CLIENT_STALE_MS = 5_000;

/**
 * Turns stream entries into store updates. Until per-car analysis exists, one client at a time drives the server
 * (Docs/Specs/contracts/redis-streams.md, "Several clients"): the first to send, sticky until it goes silent. Every
 * other client is only recorded. The 60 Hz path is a decode and a store write.
 *
 * Each handler returns what it accepted (the decoded frame or event), or null when the entry was malformed or came
 * from a client that is only recorded. `AnalysisPipeline` runs analysis on accepted entries only.
 */
export class TelemetryIngest {
  private accepted: { id: string; lastSeen: number } | null = null;
  private readonly acceptedListeners = new Set<() => void>();

  constructor(
    private readonly store: TelemetryStore,
    private readonly logger: NamespacedLogger,
    private readonly now: () => number = Date.now,
    private readonly linker?: Pick<IracingLinker, 'seen'>,
    private readonly membership?: Pick<SessionMembership, 'onClientEvent'>
  ) {}

  /** The client whose entries drive the store, if any has sent. */
  acceptedClient(): string | null {
    return this.accepted?.id ?? null;
  }

  /** Told when another client becomes the accepted one: the player car may have changed. Returns the remover. */
  onAcceptedChange(listener: () => void): () => void {
    this.acceptedListeners.add(listener);
    return () => this.acceptedListeners.delete(listener);
  }

  live = (payload: string): LiveFrame | null => {
    const raw = parseRawFrame(payload);
    if (!raw) return null;

    const receivedAt = this.now();
    const frame = toLiveFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;

    this.store.recordClient(clientId, { live: frame, liveReceivedAt: receivedAt }, receivedAt);
    if (!this.accept(clientId, receivedAt)) return null;

    this.store.setLive(frame, receivedAt);
    return frame;
  };

  session = (payload: string): SessionFrame | null => {
    const raw = parseRawFrame(payload);
    if (!raw) return null;

    const receivedAt = this.now();
    const frame = toSessionFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;

    this.store.recordClient(clientId, { session: frame, sessionReceivedAt: receivedAt }, receivedAt);
    if (!this.accept(clientId, receivedAt)) return null;

    this.store.setSessionFrame(frame, receivedAt);
    return frame;
  };

  sessionEvent = (payload: string): SessionEvent | null => {
    const event = parseJson(payload);
    if (!isSessionEvent(event)) {
      this.logger.warn('Ignoring a malformed session event', { snippet: payload.slice(0, 200) });
      return null;
    }

    const receivedAt = this.now();
    const clientId = event.client_id || LEGACY_CLIENT;
    const info = event.active ? event : null;

    this.store.recordClient(clientId, { sessionInfo: info }, receivedAt);
    // Every client, accepted or only recorded: any registered client can link its driver's iRacing account, and any
    // registered client in the live session binds its owner to it.
    void this.linker?.seen(clientId, event);
    const accepted = this.accept(clientId, receivedAt);
    void this.membership?.onClientEvent(clientId, event, accepted);
    if (!accepted) return null;

    this.store.setSessionInfo(info);
    if (event.active) this.store.setConnection(true, receivedAt);
    return event;
  };

  connectionEvent = (payload: string): ConnectionEvent | null => {
    const event = parseJson(payload);
    if (!isConnectionEvent(event)) {
      this.logger.warn('Ignoring a malformed connection event', { snippet: payload.slice(0, 200) });
      return null;
    }

    const receivedAt = this.now();
    const clientId = event.client_id || LEGACY_CLIENT;
    const connected = event.status === 'Connected';

    this.store.recordClient(clientId, { iracingConnected: connected }, receivedAt);
    if (!this.accept(clientId, receivedAt)) return null;

    this.store.setConnection(connected, event.ts);
    if (!connected) this.store.setSessionInfo(null);
    return event;
  };

  private accept(clientId: string, now: number): boolean {
    const current = this.accepted;

    if (!current || current.id === clientId || now - current.lastSeen > CLIENT_STALE_MS) {
      this.accepted = { id: clientId, lastSeen: now };
      if (current?.id !== clientId) this.acceptedChanged(clientId);
      return true;
    }

    return false;
  }

  private acceptedChanged(clientId: string): void {
    for (const listener of this.acceptedListeners) {
      try {
        listener();
      } catch (err) {
        this.logger.warn('An accepted-client listener failed', { clientId, error: String(err) });
      }
    }
  }
}

function parseJson(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
