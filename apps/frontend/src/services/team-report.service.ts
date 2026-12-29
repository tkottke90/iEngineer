import type { IncidentLimits, IncidentLimitsRequest, TeamReport } from '@iracing-engineer/types';
import { apiFetch } from './api';

type Fetcher = <T>(path: string, init?: RequestInit) => Promise<T>;

const base = (sessionKey: string) => `/api/v1/sessions/${encodeURIComponent(sessionKey)}`;

/** The team report and incident limits (Docs/Specs/contracts/team-report.md). */
export function teamReportApi(fetcher: Fetcher = apiFetch) {
  return {
    report: (sessionKey: string, carIdx: number) =>
      fetcher<TeamReport>(`${base(sessionKey)}/team?carIdx=${carIdx}`),
    saveLimits: (sessionKey: string, body: IncidentLimitsRequest) =>
      fetcher<{ limits: IncidentLimits | null }>(`${base(sessionKey)}/incident-limits`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
  };
}

export type TeamReportApi = ReturnType<typeof teamReportApi>;
