import { isConnectionEvent, isSessionEvent } from '@iracing-engineer/types';
import { ClientFrames } from '../../src/entities/telemetry-store.js';
import type { SessionContext } from '../../src/entities/session-context.js';
import { LEGACY_CLIENT } from '../../src/entities/session-router.js';
import {
  parseRawFrame,
  toLiveFrame,
  toSessionFrame,
} from '../../src/utils/telemetry-decode.utils.js';

/** Wire handlers feeding one context, as the stream consumer calls the router's. */
export interface SessionFeed {
  clients: ClientFrames;
  live(payload: string): Promise<void>;
  session(payload: string): Promise<void>;
  sessionEvent(payload: string): Promise<void>;
  connectionEvent(payload: string): Promise<void>;
}

const parse = (payload: string): unknown => {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
};

/**
 * Feeds wire payloads into one session context the way `SessionRouter` does for a client already in it: decode,
 * record the client's frame, then hand it to the context, which decides what it does. For tests of one session's
 * analysis; routing between sessions is `SessionRouter`'s, tested there.
 */
export function feedContext(context: SessionContext, now: () => number = Date.now): SessionFeed {
  const clients = new ClientFrames();
  return {
    clients,
    async live(payload) {
      const raw = parseRawFrame(payload);
      if (!raw) return;
      const t = now();
      const frame = toLiveFrame(raw, t);
      const id = frame.clientId || LEGACY_CLIENT;
      clients.record(id, { live: frame, liveReceivedAt: t }, t);
      await context.live(id, frame, t);
    },
    async session(payload) {
      const raw = parseRawFrame(payload);
      if (!raw) return;
      const t = now();
      const frame = toSessionFrame(raw, t);
      const id = frame.clientId || LEGACY_CLIENT;
      clients.record(id, { session: frame, sessionReceivedAt: t }, t);
      await context.session(id, frame, t);
    },
    async sessionEvent(payload) {
      const event = parse(payload);
      if (!isSessionEvent(event)) return;
      const t = now();
      const id = event.client_id || LEGACY_CLIENT;
      clients.record(id, { sessionInfo: event.active ? event : null }, t);
      await context.sessionEvent(id, event, t);
    },
    async connectionEvent(payload) {
      const event = parse(payload);
      if (!isConnectionEvent(event)) return;
      const t = now();
      const id = event.client_id || LEGACY_CLIENT;
      clients.record(id, { iracingConnected: event.status === 'Connected' }, t);
      await context.connectionEvent(id, event, t);
    },
  };
}
