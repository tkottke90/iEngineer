import { isConnectionEvent, isSessionEvent } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { StreamHandlers } from './stream-consumer.js';
import type { TelemetryStore } from './telemetry-store.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../utils/telemetry-decode.utils.js';

/** Stands in for a client that predates `_client` / `client_id`. */
export const LEGACY_CLIENT = 'legacy';
/** An accepted client silent for this long gives way to the next one that sends. */
export const CLIENT_STALE_MS = 5_000;

/**
 * Turns stream entries into store updates. Until per-car analysis exists, one client at a time drives the server
 * (Docs/Specs/contracts/redis-streams.md, "Several clients"): the first to send, sticky until it goes silent. Every
 * other client is only recorded. The 60 Hz path is a decode and a store write.
 */
export class TelemetryIngest implements StreamHandlers {
  private accepted: { id: string; lastSeen: number } | null = null;

  constructor(
    private readonly store: TelemetryStore,
    private readonly logger: NamespacedLogger,
    private readonly now: () => number = Date.now
  ) {}

  /** The client whose entries drive the store, if any has sent. */
  acceptedClient(): string | null {
    return this.accepted?.id ?? null;
  }

  live = (payload: string): void => {
    const raw = parseRawFrame(payload);
    if (!raw) return;

    const receivedAt = this.now();
    const frame = toLiveFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;

    this.store.recordClient(clientId, { live: frame, liveReceivedAt: receivedAt }, receivedAt);
    if (!this.accept(clientId, receivedAt)) return;

    this.store.setLive(frame, receivedAt);
  };

  session = (payload: string): void => {
    const raw = parseRawFrame(payload);
    if (!raw) return;

    const receivedAt = this.now();
    const frame = toSessionFrame(raw, receivedAt);
    const clientId = frame.clientId || LEGACY_CLIENT;

    this.store.recordClient(clientId, { session: frame, sessionReceivedAt: receivedAt }, receivedAt);
    if (!this.accept(clientId, receivedAt)) return;

    this.store.setSessionFrame(frame, receivedAt);
  };

  sessionEvent = (payload: string): void => {
    const event = parseJson(payload);
    if (!isSessionEvent(event)) {
      this.logger.warn('Ignoring a malformed session event', { snippet: payload.slice(0, 200) });
      return;
    }

    const receivedAt = this.now();
    const clientId = event.client_id || LEGACY_CLIENT;
    const info = event.active ? event : null;

    this.store.recordClient(clientId, { sessionInfo: info }, receivedAt);
    if (!this.accept(clientId, receivedAt)) return;

    this.store.setSessionInfo(info);
    if (event.active) this.store.setConnection(true, receivedAt);
  };

  connectionEvent = (payload: string): void => {
    const event = parseJson(payload);
    if (!isConnectionEvent(event)) {
      this.logger.warn('Ignoring a malformed connection event', { snippet: payload.slice(0, 200) });
      return;
    }

    const receivedAt = this.now();
    const clientId = event.client_id || LEGACY_CLIENT;
    const connected = event.status === 'Connected';

    this.store.recordClient(clientId, { iracingConnected: connected }, receivedAt);
    if (!this.accept(clientId, receivedAt)) return;

    this.store.setConnection(connected, event.ts);
    if (!connected) this.store.setSessionInfo(null);
  };

  private accept(clientId: string, now: number): boolean {
    const current = this.accepted;

    if (!current || current.id === clientId || now - current.lastSeen > CLIENT_STALE_MS) {
      this.accepted = { id: clientId, lastSeen: now };
      return true;
    }

    return false;
  }
}

function parseJson(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
