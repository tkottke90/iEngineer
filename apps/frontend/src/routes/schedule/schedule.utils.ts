import {
  SCHEDULE_STATUSES,
  type RequiredSetting,
  type ScheduleListItem,
  type ScheduleStatus,
} from '@iracing-engineer/types';

// Pure helpers for the Schedule pages (Docs/Specs/schedule-core.md §3).

export const STATUS_LABELS: Record<ScheduleStatus, string> = {
  draft: 'Draft',
  signup_open: 'Signup open',
  final: 'Final',
  live: 'Live',
  completed: 'Completed',
};

/** The list's filters, in the list's order (P15). */
export type StatusFilter = 'all' | ScheduleStatus;
export const STATUS_FILTERS: StatusFilter[] = [
  'all',
  'live',
  'signup_open',
  'final',
  'draft',
  'completed',
];

/** `?status=` as a filter; anything else is all. */
export function parseStatusFilter(value: unknown): StatusFilter {
  return (SCHEDULE_STATUSES as readonly unknown[]).includes(value)
    ? (value as ScheduleStatus)
    : 'all';
}

export function filterLabel(filter: StatusFilter): string {
  return filter === 'all' ? 'All' : STATUS_LABELS[filter];
}

/** How many schedules each filter holds. */
export function filterCounts(
  items: readonly Pick<ScheduleListItem, 'status'>[],
): Record<StatusFilter, number> {
  const counts = Object.fromEntries(STATUS_FILTERS.map((f) => [f, 0])) as Record<
    StatusFilter,
    number
  >;
  counts.all = items.length;
  for (const item of items) counts[item.status] += 1;
  return counts;
}

export function filtered<T extends Pick<ScheduleListItem, 'status'>>(
  items: readonly T[],
  filter: StatusFilter,
): T[] {
  return filter === 'all' ? [...items] : items.filter((i) => i.status === filter);
}

/** `4 in use or planned · 2 completed`. */
export function countText(items: readonly Pick<ScheduleListItem, 'status'>[]): string {
  const completed = items.filter((i) => i.status === 'completed').length;
  return `${items.length - completed} in use or planned · ${completed} completed`;
}

/** A tag's state: lit while people are signing up or racing. */
export function statusState(status: ScheduleStatus): 'on' | 'off' {
  return status === 'live' || status === 'signup_open' ? 'on' : 'off';
}

const SETTING_LABELS: Record<RequiredSetting, string> = {
  durationMin: 'Duration',
  stintMin: 'Stint length',
  lapTimeMs: 'Planned lap time',
};

/** Where a schedule stands (P14): the first setting it still needs, else its open positions. */
export function standingText(
  item: Pick<ScheduleListItem, 'missing' | 'openPositions' | 'slotCount'>,
): string {
  if (item.missing.length > 0) return `${SETTING_LABELS[item.missing[0]]} not set`;
  return `${item.openPositions} of ${2 * item.slotCount} positions open`;
}

/** `24 h`, `6 h 30 min`, `45 min`; `—` when unset. */
export function durationText(minutes: number | null): string {
  if (minutes === null) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The row's second line: `Daytona road course · 26 stints of 55 min`. */
export function subtitle(item: Pick<ScheduleListItem, 'event' | 'slotCount' | 'stintMin'>): string {
  const event = item.event ?? 'No event chosen';
  if (item.stintMin === null) return `${event} · stint length not set`;
  return `${event} · ${item.slotCount} stints of ${item.stintMin} min`;
}

/** The race start in the viewer's local time (X2), `Sat, 23 Jan 2027, 14:00`; `Not set` without one. */
export function startText(startsAt: string | null, timeZone?: string): string {
  if (startsAt === null) return 'Not set';
  return new Date(startsAt).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  });
}

/** A member chip's text: the first two letters of their name. */
export function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || '?';
}

/** The row's main action (P16). */
export function mainAction(status: ScheduleStatus): string {
  if (status === 'live') return 'Open live';
  if (status === 'completed') return 'View';
  return 'Manage';
}

export const schedulePath = (id: number): string => `/schedule/${id}`;
