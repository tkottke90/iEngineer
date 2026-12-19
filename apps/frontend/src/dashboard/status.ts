import type { DashboardDTO, LiveScope } from '@iracing-engineer/types';
import type { DashboardSnapshot } from '@/models/live-state.model';
import { NotBoundError, UnauthorizedError } from '@/services/api';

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
    {
      key: 'rec',
      label: 'Rec',
      state: persistence === null ? 'off' : persistence.healthy ? 'on' : 'alert',
    },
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

/** The one tag to show instead of the dashboard's own when there is no fresh snapshot; null when it is fresh. */
export function connectionState(
  snapshot: DashboardSnapshot,
): { state: TagState; label: string } | null {
  if (snapshot.status === 'ready') return null;
  if (snapshot.status === 'loading') return { state: 'off', label: 'Connecting' };
  if (snapshot.error instanceof UnauthorizedError) return { state: 'alert', label: 'Signed out' };
  if (snapshot.error instanceof NotBoundError) return { state: 'off', label: 'No session' };
  return { state: 'alert', label: 'Offline' };
}

/**
 * `Car #<number>` while the page shows a car other than the player's, the one with telemetry (Docs/Specs/live-views.md
 * §4); null for the player car, no car, or no snapshot.
 */
export function viewedCarLabel(scope: LiveScope | null, dto: DashboardDTO | null): string | null {
  if (!scope || scope.carIdx === null || !dto?.session) return null;
  if (scope.carIdx === dto.session.playerCarIdx) return null;
  const car = dto.camera.cars.find((c) => c.carIdx === scope.carIdx);
  return car ? `Car #${car.carNumber}` : `Car ${scope.carIdx}`;
}
