import type { ExploreCatalogue, ExploreQuery, ExploreResult } from '@iracing-engineer/types';
import type { SessionSummary } from '@/routes/data-explorer/explore-query.utils';
import { apiFetch, apiSend } from './api';

// The Data Explorer's server calls (Docs/Specs/contracts/explore-api.md).

type Fetcher = <T>(path: string) => Promise<T>;
type Sender = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export interface ExploreApi {
  catalogue(): Promise<ExploreCatalogue>;
  sessions(): Promise<SessionSummary[]>;
  run(query: ExploreQuery): Promise<ExploreResult>;
  /** A session's cars, for picking specific ones. */
  cars(sessionKey: string): Promise<SessionCar[]>;
}

/** A car in a session, as the car picker lists it. */
export interface SessionCar {
  carIdx: number;
  carNumber: string | null;
  teamName: string | null;
  carClassName: string | null;
}

/** What the page can choose from; a malformed answer reads as an empty catalogue rather than breaking the page. */
export async function fetchCatalogue(fetcher: Fetcher = apiFetch): Promise<ExploreCatalogue> {
  const body = await fetcher<Partial<ExploreCatalogue> | null>('/api/v1/explore/catalogue');
  if (!body || !Array.isArray(body.sources) || !body.limits)
    throw new Error('The catalogue is malformed');
  return { sources: body.sources, limits: body.limits };
}

/** The caller's sessions, newest first. */
export async function listSessions(fetcher: Fetcher = apiFetch): Promise<SessionSummary[]> {
  const body = await fetcher<{ sessions?: unknown } | null>('/api/v1/metrics/sessions?limit=30');
  if (!Array.isArray(body?.sessions)) return [];
  return body.sessions.flatMap((s: unknown) => {
    const row = s as Partial<Record<keyof SessionSummary, unknown>>;
    if (typeof row?.sessionKey !== 'string' || typeof row.startedAt !== 'string') return [];
    return [
      {
        sessionKey: row.sessionKey,
        trackName: typeof row.trackName === 'string' ? row.trackName : null,
        ...(typeof row.sessionType === 'string' && { sessionType: row.sessionType }),
        startedAt: row.startedAt,
      },
    ];
  });
}

/** A session's cars (`/metrics/sessions/:key/targets`); a malformed answer reads as none. */
export async function listSessionCars(
  sessionKey: string,
  fetcher: Fetcher = apiFetch,
): Promise<SessionCar[]> {
  const body = await fetcher<{ cars?: unknown } | null>(
    `/api/v1/metrics/sessions/${encodeURIComponent(sessionKey)}/targets`,
  );
  if (!Array.isArray(body?.cars)) return [];
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  return body.cars.flatMap((c: unknown) => {
    const row = c as {
      carIdx?: unknown;
      carNumber?: unknown;
      teamName?: unknown;
      carClassName?: unknown;
    };
    if (!Number.isInteger(row?.carIdx)) return [];
    return [
      {
        carIdx: row.carIdx as number,
        carNumber: text(row.carNumber),
        teamName: text(row.teamName),
        carClassName: text(row.carClassName),
      },
    ];
  });
}

export function runExplore(query: ExploreQuery, send: Sender = apiSend): Promise<ExploreResult> {
  return send<ExploreResult>('POST', '/api/v1/explore', { query });
}

export const exploreApi: ExploreApi = {
  catalogue: () => fetchCatalogue(),
  sessions: () => listSessions(),
  run: (query) => runExplore(query),
  cars: (sessionKey) => listSessionCars(sessionKey),
};
