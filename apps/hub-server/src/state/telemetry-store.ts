import type { LiveFrame, SessionEvent, SessionFrame } from '@iracing-engineer/types';

/**
 * Latest decoded input from each Redis stream, with hub-side receive times.
 * The live and session streams stay separate inputs; consumers combine them
 * here when they need both. In-memory only — the live path never waits on
 * Redis or PostgreSQL.
 */
/** What one client last sent. The singleton fields below mirror the accepted client. */
export interface ClientTelemetry {
  live: LiveFrame | null;
  liveReceivedAt: number | null;
  session: SessionFrame | null;
  sessionReceivedAt: number | null;
  sessionInfo: SessionEvent | null;
  iracingConnected: boolean | null;
  /** Hub clock of the last entry of any kind from this client. */
  lastSeen: number;
}

export interface TelemetryStoreState {
  clients: Map<string, ClientTelemetry>;
  iracingConnected: boolean | null;
  connectionChangedAt: number | null;
  sessionInfo: SessionEvent | null;
  sessionKey: string | null;
  live: LiveFrame | null;
  liveReceivedAt: number | null;
  session: SessionFrame | null;
  sessionReceivedAt: number | null;
}

const KEY = Symbol.for('iracing-engineer.telemetry-store');
type G = typeof globalThis & { [KEY]?: TelemetryStoreState };

function initial(): TelemetryStoreState {
  return {
    clients: new Map(),
    iracingConnected: null,
    connectionChangedAt: null,
    sessionInfo: null,
    sessionKey: null,
    live: null,
    liveReceivedAt: null,
    session: null,
    sessionReceivedAt: null,
  };
}

// Anchored on globalThis so Vite dev's SSR module duplication still shares one
// store between the pipeline and page loaders.
function store(): TelemetryStoreState {
  const g = globalThis as G;
  if (!g[KEY]) g[KEY] = initial();
  return g[KEY]!;
}

export function getTelemetryState(): Readonly<TelemetryStoreState> {
  return store();
}

/** Latest entries per client, whether or not the pipeline accepted that client. */
export function recordClient(
  clientId: string,
  patch: Partial<Omit<ClientTelemetry, 'lastSeen'>>,
  receivedAt = Date.now(),
): void {
  const clients = store().clients;
  const existing = clients.get(clientId) ?? {
    live: null,
    liveReceivedAt: null,
    session: null,
    sessionReceivedAt: null,
    sessionInfo: null,
    iracingConnected: null,
    lastSeen: receivedAt,
  };
  clients.set(clientId, { ...existing, ...patch, lastSeen: receivedAt });
}

export function setLive(frame: LiveFrame, receivedAt = Date.now()): void {
  const s = store();
  s.live = frame;
  s.liveReceivedAt = receivedAt;
}

export function setSessionFrame(frame: SessionFrame, receivedAt = Date.now()): void {
  const s = store();
  s.session = frame;
  s.sessionReceivedAt = receivedAt;
}

export function setSessionInfo(info: SessionEvent | null, sessionKey: string | null): void {
  const s = store();
  s.sessionInfo = info;
  s.sessionKey = sessionKey;
}

export function setConnection(connected: boolean, at = Date.now()): void {
  const s = store();
  s.iracingConnected = connected;
  s.connectionChangedAt = at;
}

/** Test helper. */
export function resetTelemetryStore(): void {
  (globalThis as G)[KEY] = initial();
}
