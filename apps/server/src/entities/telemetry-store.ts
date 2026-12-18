import type { LiveFrame, SessionEvent, SessionFrame } from '@iracing-engineer/types';

/** What one client last sent. */
export interface ClientTelemetry {
  live: LiveFrame | null;
  liveReceivedAt: number | null;
  session: SessionFrame | null;
  sessionReceivedAt: number | null;
  sessionInfo: SessionEvent | null;
  iracingConnected: boolean | null;
  /** Server clock of the last entry of any kind from this client. */
  lastSeen: number;
}

/**
 * A live frame older than this (ms) is stale: the player has left the car or the stream has stopped. The same threshold
 * as `CarTracker`'s `MAX_LIVE_AGE_MS` and the browser feed's `stale` (Docs/Specs/contracts/browser-feed.md).
 */
export const LIVE_STALE_MS = 2_000;

/**
 * Every client's latest entries, whatever session it is in (Docs/Specs/concurrent-sessions.md §1). Clients are not
 * per session: the router records each entry here before routing it, and the camera panel reads a client's view here.
 */
export class ClientFrames {
  readonly clients = new Map<string, ClientTelemetry>();

  get(clientId: string): ClientTelemetry | undefined {
    return this.clients.get(clientId);
  }

  /** Records a client's latest entries, whether or not it drives a session. */
  record(
    clientId: string,
    patch: Partial<Omit<ClientTelemetry, 'lastSeen'>>,
    receivedAt: number,
  ): void {
    const existing = this.clients.get(clientId) ?? {
      live: null,
      liveReceivedAt: null,
      session: null,
      sessionReceivedAt: null,
      sessionInfo: null,
      iracingConnected: null,
      lastSeen: receivedAt,
    };

    this.clients.set(clientId, { ...existing, ...patch, lastSeen: receivedAt });
  }
}

/**
 * One session's latest decoded input from each stream, with server-side receive times, from the client that drives the
 * session. The live and session streams stay separate inputs; readers combine them. In memory only: the live path never
 * waits on Redis or PostgreSQL.
 */
export class TelemetryStore {
  iracingConnected: boolean | null = null;
  connectionChangedAt: number | null = null;
  sessionInfo: SessionEvent | null = null;
  /** The session key the analysis pipeline derived; null between sessions or without a pipeline. */
  sessionKey: string | null = null;
  live: LiveFrame | null = null;
  liveReceivedAt: number | null = null;
  session: SessionFrame | null = null;
  sessionReceivedAt: number | null = null;

  setLive(frame: LiveFrame, receivedAt: number): void {
    this.live = frame;
    this.liveReceivedAt = receivedAt;
  }

  /** The latest live frame if it arrived at most `LIVE_STALE_MS` before `now`, else null. */
  freshLive(now: number): LiveFrame | null {
    if (this.live === null || this.liveReceivedAt === null) return null;
    return now - this.liveReceivedAt <= LIVE_STALE_MS ? this.live : null;
  }

  setSessionFrame(frame: SessionFrame, receivedAt: number): void {
    this.session = frame;
    this.sessionReceivedAt = receivedAt;
  }

  setSessionInfo(info: SessionEvent | null): void {
    this.sessionInfo = info;
  }

  setSessionKey(key: string | null): void {
    this.sessionKey = key;
  }

  setConnection(connected: boolean, at: number): void {
    this.iracingConnected = connected;
    this.connectionChangedAt = at;
  }
}
