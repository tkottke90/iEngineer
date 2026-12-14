import type { DashboardDTO, RaceEvent, RaceState } from '@iracing-engineer/types';
import { useEffect, useState } from 'preact/hooks';
import { EventLog, type EventLogSnapshot } from '@/models/event-log.model';
import { LiveState, type LiveSnapshot } from '@/models/live-state.model';
import { apiFetch, UnauthorizedError } from './api';
import { socket as defaultSocket, type SocketClient } from './socket';

const POLL_MS = 1000;
/** Every channel sends at least once a second; this much silence on an open socket means it is dead. */
const WATCHDOG_MS = 3000;

export function fetchDashboard(signal?: AbortSignal): Promise<DashboardDTO> {
  return apiFetch<DashboardDTO>('/api/v1/dashboard', { signal });
}

export function fetchRaceState(signal?: AbortSignal): Promise<RaceState> {
  return apiFetch<RaceState>('/api/v1/race-state', { signal });
}

export interface LiveFeedOptions<T> {
  /** The server channel that pushes this value. */
  channel: string;
  /** The REST read used while the socket is not open. */
  fetcher: (signal: AbortSignal) => Promise<T>;
  socket?: Pick<SocketClient, 'status' | 'subscribe' | 'onStatus'>;
  intervalMs?: number;
  watchdogMs?: number;
  state?: LiveState<T>;
}

export interface LiveFeed<T> {
  state: LiveState<T>;
  /** Counts a user in; the first starts the feed. Returns the release, and the last release stops it. */
  acquire(): () => void;
}

/**
 * A value the server pushes on a channel, kept while anything uses it. The socket is the source; while it is not
 * open, the REST read is polled instead (one request at a time, `intervalMs` after the last answer). A poll that comes
 * back unauthorized stops polling: the browser is off to sign in, or sign-in failed.
 */
export function createLiveFeed<T>({
  channel,
  fetcher,
  socket = defaultSocket,
  intervalMs = POLL_MS,
  watchdogMs = WATCHDOG_MS,
  state = new LiveState<T>(),
}: LiveFeedOptions<T>): LiveFeed<T> {
  let users = 0;
  let stopFeed: (() => void) | undefined;

  let polling = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;

  async function poll() {
    const controller = new AbortController();
    inFlight = controller;
    try {
      state.update(await fetcher(controller.signal));
    } catch (error) {
      if (controller.signal.aborted) return;
      state.fail(error instanceof Error ? error : new Error(String(error)));
      if (error instanceof UnauthorizedError) {
        polling = false;
        return;
      }
    }
    if (!controller.signal.aborted && polling) pollTimer = setTimeout(poll, intervalMs);
  }

  function startPolling() {
    if (polling) return;
    polling = true;
    void poll();
  }

  function stopPolling() {
    polling = false;
    clearTimeout(pollTimer);
    inFlight?.abort();
  }

  function armWatchdog() {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => state.fail(new Error(`No ${channel} updates from the server`)), watchdogMs);
  }

  function follow() {
    if (socket.status === 'open') {
      stopPolling();
      armWatchdog();
    } else {
      clearTimeout(watchdog);
      startPolling();
    }
  }

  function start() {
    const unsubscribe = socket.subscribe(channel, (details) => {
      state.update(details as T);
      armWatchdog();
    });
    const offStatus = socket.onStatus(follow);
    follow();

    return () => {
      unsubscribe();
      offStatus();
      stopPolling();
      clearTimeout(watchdog);
    };
  }

  return {
    state,
    acquire() {
      if (users++ === 0) stopFeed = start();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--users === 0) stopFeed?.();
      };
    },
  };
}

function useLiveFeed<T>(feed: LiveFeed<T>): LiveSnapshot<T> {
  const [snapshot, setSnapshot] = useState(feed.state.snapshot);

  useEffect(() => {
    const unsubscribe = feed.state.subscribe(() => setSnapshot(feed.state.snapshot));
    setSnapshot(feed.state.snapshot);
    const release = feed.acquire();
    return () => {
      unsubscribe();
      release();
    };
  }, [feed]);

  return snapshot;
}

const dashboardFeed = createLiveFeed<DashboardDTO>({ channel: 'dashboard', fetcher: fetchDashboard });
const raceFeed = createLiveFeed<RaceState>({ channel: 'race', fetcher: fetchRaceState });

/** The live dashboard; fed while at least one component is mounted with it. */
export function useDashboard(): LiveSnapshot<DashboardDTO> {
  return useLiveFeed(dashboardFeed);
}

/** The field-wide race state; fed while at least one component is mounted with it. */
export function useRaceState(): LiveSnapshot<RaceState> {
  return useLiveFeed(raceFeed);
}

export interface EventFeed {
  log: EventLog;
  /** Counts a user in; the first subscribes to the channel. Returns the release; the last release leaves it. */
  acquire(): () => void;
}

/** The subscribe reply carries the session's recent events; each push is one event. */
function isReply(details: unknown): details is { sessionId: string | null; events: RaceEvent[] } {
  return typeof details === 'object' && details !== null && Array.isArray((details as { events?: unknown }).events);
}

function isEvent(details: unknown): details is RaceEvent {
  return typeof details === 'object' && details !== null && typeof (details as { type?: unknown }).type === 'string';
}

/**
 * The race event log, fed by the `events` channel while anything uses it. No polling and no watchdog: a quiet channel
 * is normal, and on reconnect the subscribe reply refills the log.
 */
export function createEventFeed({
  socket = defaultSocket,
  log = new EventLog(),
}: { socket?: Pick<SocketClient, 'subscribe'>; log?: EventLog } = {}): EventFeed {
  let users = 0;
  let leave: (() => void) | undefined;

  return {
    log,
    acquire() {
      if (users++ === 0) {
        leave = socket.subscribe('events', (details) => {
          if (isReply(details)) log.load(details.sessionId, details.events);
          else if (isEvent(details)) log.add(details);
        });
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--users === 0) leave?.();
      };
    },
  };
}

const eventFeed = createEventFeed();

/** The session's race events, newest first, and whether the socket is open to bring new ones. */
export function useRaceEvents(): { log: EventLogSnapshot; connected: boolean } {
  const [log, setLog] = useState(eventFeed.log.snapshot);
  const [connected, setConnected] = useState(defaultSocket.status === 'open');

  useEffect(() => {
    const offLog = eventFeed.log.subscribe(() => setLog(eventFeed.log.snapshot));
    const offStatus = defaultSocket.onStatus((status) => setConnected(status === 'open'));
    setLog(eventFeed.log.snapshot);
    setConnected(defaultSocket.status === 'open');
    const release = eventFeed.acquire();
    return () => {
      offLog();
      offStatus();
      release();
    };
  }, []);

  return { log, connected };
}
