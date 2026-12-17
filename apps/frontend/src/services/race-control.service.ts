import type { DashboardDTO, RaceEvent, RaceState } from '@iracing-engineer/types';
import { computed, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { EventLog, type EventLogSnapshot } from '@/models/event-log.model';
import { LiveState, type LiveSnapshot } from '@/models/live-state.model';
import { ApiError, apiFetch, NotBoundError, UnauthorizedError } from './api';
import { socket as defaultSocket, type SocketClient } from './socket';

const POLL_MS = 1000;
/** How often a user not bound to the live session checks again, so they recover without a reload once bound. */
const NOT_BOUND_POLL_MS = 10_000;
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
  /** The poll interval while the user is not bound to the live session. */
  notBoundMs?: number;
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
  notBoundMs = NOT_BOUND_POLL_MS,
  watchdogMs = WATCHDOG_MS,
  state = new LiveState<T>(),
}: LiveFeedOptions<T>): LiveFeed<T> {
  let users = 0;
  let stopFeed: (() => void) | undefined;

  let polling = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  // Not bound to the live session (Docs/Specs/session-bindings.md §5): off the socket, polling slowly until a poll
  // succeeds, then back on the socket.
  let notBound = false;
  let leaveChannel: (() => void) | undefined;

  async function poll() {
    const controller = new AbortController();
    inFlight = controller;
    try {
      const value = await fetcher(controller.signal);
      state.update(value);
      if (notBound) {
        notBound = false;
        polling = false;
        joinChannel();
        follow();
        return;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 404 && !(error instanceof UnauthorizedError)) {
        refuse();
      } else {
        state.fail(error instanceof Error ? error : new Error(String(error)));
      }
      if (error instanceof UnauthorizedError) {
        polling = false;
        return;
      }
    }
    if (!controller.signal.aborted && polling) pollTimer = setTimeout(poll, notBound ? notBoundMs : intervalMs);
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

  /** The server refused this user the live session: leave the channel and check back slowly. */
  function refuse() {
    state.fail(new NotBoundError());
    if (notBound) return;
    notBound = true;
    clearTimeout(watchdog);
    leaveChannel?.();
    leaveChannel = undefined;
    if (!polling) {
      polling = true;
      pollTimer = setTimeout(poll, notBoundMs);
    }
  }

  function follow() {
    if (notBound) return;
    if (socket.status === 'open') {
      stopPolling();
      armWatchdog();
    } else {
      clearTimeout(watchdog);
      startPolling();
    }
  }

  function joinChannel() {
    leaveChannel = socket.subscribe(
      channel,
      (details) => {
        state.update(details as T);
        armWatchdog();
      },
      () => refuse(),
    );
  }

  function start() {
    joinChannel();
    const offStatus = socket.onStatus(follow);
    follow();

    return () => {
      leaveChannel?.();
      leaveChannel = undefined;
      offStatus();
      stopPolling();
      clearTimeout(watchdog);
      notBound = false;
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

function useLiveFeed<T>(feed: LiveFeed<T>): ReadonlySignal<LiveSnapshot<T>> {
  useEffect(() => feed.acquire(), [feed]);
  return feed.state.snapshot;
}

const dashboardFeed = createLiveFeed<DashboardDTO>({ channel: 'dashboard', fetcher: fetchDashboard });
const raceFeed = createLiveFeed<RaceState>({ channel: 'race', fetcher: fetchRaceState });

/** The live dashboard; fed while at least one component is mounted with it. */
export function useDashboard(): ReadonlySignal<LiveSnapshot<DashboardDTO>> {
  return useLiveFeed(dashboardFeed);
}

/** The field-wide race state; fed while at least one component is mounted with it. */
export function useRaceState(): ReadonlySignal<LiveSnapshot<RaceState>> {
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
  notBoundMs = NOT_BOUND_POLL_MS,
}: { socket?: Pick<SocketClient, 'subscribe'>; log?: EventLog; notBoundMs?: number } = {}): EventFeed {
  let users = 0;
  let leave: (() => void) | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function join() {
    leave = socket.subscribe(
      'events',
      (details) => {
        if (isReply(details)) log.load(details.sessionId, details.events);
        else if (isEvent(details)) log.add(details);
      },
      // Not bound to the live session: leave, and ask again later in case the user has been bound since.
      () => {
        leave?.();
        leave = undefined;
        retry = setTimeout(() => {
          retry = undefined;
          if (users > 0) join();
        }, notBoundMs);
      },
    );
  }

  return {
    log,
    acquire() {
      if (users++ === 0) join();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--users === 0) {
          clearTimeout(retry);
          retry = undefined;
          leave?.();
          leave = undefined;
        }
      };
    },
  };
}

/** Whether the socket is open, for rendering. */
export function socketOpen(socket: Pick<SocketClient, 'statusSignal'>): ReadonlySignal<boolean> {
  return computed(() => socket.statusSignal.value === 'open');
}

const eventFeed = createEventFeed();
const connected = socketOpen(defaultSocket);

/** The session's race events, newest first, and whether the socket is open to bring new ones. */
export function useRaceEvents(): { log: ReadonlySignal<EventLogSnapshot>; connected: ReadonlySignal<boolean> } {
  useEffect(() => eventFeed.acquire(), []);
  return { log: eventFeed.log.snapshot, connected };
}
