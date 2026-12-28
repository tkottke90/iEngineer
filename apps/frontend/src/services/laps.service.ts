import type { SessionEarlierLaps, SessionLaps } from '@iracing-engineer/types';
import { apiFetch } from './api';

type Fetcher = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * One of the caller's cars' laps and stints for a whole session (Docs/Specs/race-control-lap-history.md §1). A car
 * that is not the caller's answers 404; an unreadable database, 503.
 */
export function fetchSessionLaps(
  sessionKey: string,
  carIdx: number,
  signal?: AbortSignal,
  fetcher: Fetcher = apiFetch,
): Promise<SessionLaps> {
  return fetcher<SessionLaps>(
    `/api/v1/sessions/${encodeURIComponent(sessionKey)}/laps?carIdx=${carIdx}`,
    { signal },
  );
}

/** The same car's laps in the event's earlier sessions (Docs/Specs/race-control-earlier-laps.md). */
export function fetchEarlierLaps(
  sessionKey: string,
  carIdx: number,
  signal?: AbortSignal,
  fetcher: Fetcher = apiFetch,
): Promise<SessionEarlierLaps> {
  return fetcher<SessionEarlierLaps>(
    `/api/v1/sessions/${encodeURIComponent(sessionKey)}/laps/earlier?carIdx=${carIdx}`,
    { signal },
  );
}
