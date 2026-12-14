import type { DashboardDTO } from '@iracing-engineer/types';

export type TagState = 'on' | 'off' | 'alert';

export type StatusKey = 'live' | 'redis' | 'iracing' | 'client' | 'rec';

export interface Status {
  key: StatusKey;
  label: string;
  state: TagState;
}

export interface StatusSummary {
  text: string;
  state: TagState;
}

/** Whether live (60 Hz) telemetry is arriving: off before the first frame, alert once it goes stale. */
export function liveState(dto: DashboardDTO): TagState {
  if (dto.telemetry.stale) return 'alert';
  return dto.telemetry.liveAgeMs === null ? 'off' : 'on';
}

export function dashboardStatuses(dto: DashboardDTO): Status[] {
  const { redis, iracing, clients, persistence } = dto.connection;
  return [
    { key: 'live', label: 'Live', state: liveState(dto) },
    { key: 'redis', label: 'Redis', state: redis ? 'on' : 'alert' },
    { key: 'iracing', label: 'iRacing', state: iracing === true ? 'on' : 'off' },
    { key: 'client', label: 'Client', state: clients.length > 0 ? 'on' : 'off' },
    { key: 'rec', label: 'Rec', state: persistence === null ? 'off' : persistence.healthy ? 'on' : 'alert' },
  ];
}

export function statusSummary(statuses: Status[]): StatusSummary {
  const on = statuses.filter((s) => s.state === 'on').length;
  const state: TagState = statuses.some((s) => s.state === 'alert')
    ? 'alert'
    : on === statuses.length
      ? 'on'
      : 'off';
  return { text: `${on}/${statuses.length} OK`, state };
}
