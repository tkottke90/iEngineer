import type { DashboardDTO, RaceEvent, RaceState } from '@iracing-engineer/types';
import { computed, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { EventLog, type EventLogSnapshot } from '@/models/event-log.model';
import { LiveState, type LiveSnapshot } from '@/models/live-state.model';
import { ApiError, apiFetch, NotBoundError, UnauthorizedError } from './api';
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
 *
 * A user with no view of the live session is parked (Docs/Specs/live-views.md): the feed shows `NotBoundError` and
 * stays on the channel, and the server's `:reset` brings it back once the user has a view.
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
  // Parked: a quiet channel is expected, so the watchdog is off until the server sends this view.
  let parked = false;
  let leaveChannel: (() => void) | undefined;

  async function poll() {
    const controller = new AbortController();
    inFlight = controller;
    try {
      state.update(await fetcher(controller.signal));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (
        error instanceof ApiError &&
        error.status === 404 &&
        !(error instanceof UnauthorizedError)
      ) {
        state.fail(new NotBoundError());
      } else {
        state.fail(error instanceof Error ? error : new Error(String(error)));
      }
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
    watchdog = setTimeout(
      () => state.fail(new Error(`No ${channel} updates from the server`)),
      watchdogMs,
    );
  }

  /** The server parked this feed: no view of the live session for this user. Stay on the channel and wait. */
  function park() {
    parked = true;
    clearTimeout(watchdog);
    state.fail(new NotBoundError());
  }

  function follow() {
    if (socket.status === 'open') {
      stopPolling();
      if (!parked) armWatchdog();
    } else {
      clearTimeout(watchdog);
      startPolling();
    }
  }

  function joinChannel() {
    leaveChannel = socket.subscribe(
      channel,
      (details) => {
        parked = false;
        state.update(details as T);
        armWatchdog();
      },
      park,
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
      parked = false;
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

const dashboardFeed = createLiveFeed<DashboardDTO>({
  channel: 'dashboard',
  fetcher: fetchDashboard,
});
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
  return (
    typeof details === 'object' &&
    details !== null &&
    Array.isArray((details as { events?: unknown }).events)
  );
}

function isEvent(details: unknown): details is RaceEvent {
  return (
    typeof details === 'object' &&
    details !== null &&
    typeof (details as { type?: unknown }).type === 'string'
  );
}

/**
 * The race event log, fed by the `events` channel while anything uses it. No polling and no watchdog: a quiet channel
 * is normal. On reconnect the subscribe reply refills the log, and when the user's view changes, the `:reset` does.
 * A parked user stays on the channel.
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
        if (--users === 0) {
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
export function useRaceEvents(): {
  log: ReadonlySignal<EventLogSnapshot>;
  connected: ReadonlySignal<boolean>;
} {
  useEffect(() => eventFeed.acquire(), []);
  return { log: eventFeed.log.snapshot, connected };
}
