import type { DashboardDTO } from '@iracing-engineer/types';
import { useEffect, useState } from 'preact/hooks';
import { LiveState, type DashboardSnapshot } from '@/models/live-state.model';
import { apiFetch, UnauthorizedError } from './api';

const POLL_MS = 1000;

export function fetchDashboard(signal?: AbortSignal): Promise<DashboardDTO> {
  return apiFetch<DashboardDTO>('/api/v1/dashboard', { signal });
}

export interface DashboardPoller {
  state: LiveState<DashboardDTO>;
  /** Counts a user in; the first starts polling. Returns the release, and the last release stops it. */
  acquire(): () => void;
}

/**
 * Polls the dashboard while anything uses it: one request at a time, the next `intervalMs` after the last answer. An
 * UnauthorizedError stops it (the browser is off to sign in, or sign-in failed).
 */
export function createDashboardPoller(
  fetcher: (signal: AbortSignal) => Promise<DashboardDTO> = fetchDashboard,
  intervalMs = POLL_MS,
  state = new LiveState<DashboardDTO>(),
): DashboardPoller {
  let users = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | undefined;

  async function poll() {
    const controller = new AbortController();
    inFlight = controller;
    try {
      state.update(await fetcher(controller.signal));
    } catch (error) {
      if (controller.signal.aborted) return;
      state.fail(error instanceof Error ? error : new Error(String(error)));
      if (error instanceof UnauthorizedError) return;
    }
    if (!controller.signal.aborted && users > 0) timer = setTimeout(poll, intervalMs);
  }

  function stop() {
    clearTimeout(timer);
    inFlight?.abort();
  }

  return {
    state,
    acquire() {
      if (users++ === 0) void poll();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--users === 0) stop();
      };
    },
  };
}

const poller = createDashboardPoller();

/** The live dashboard; polls the server while at least one component is mounted with it. */
export function useDashboard(): DashboardSnapshot {
  const [snapshot, setSnapshot] = useState(poller.state.snapshot);

  useEffect(() => {
    const unsubscribe = poller.state.subscribe(() => setSnapshot(poller.state.snapshot));
    setSnapshot(poller.state.snapshot);
    const release = poller.acquire();
    return () => {
      unsubscribe();
      release();
    };
  }, []);

  return snapshot;
}
