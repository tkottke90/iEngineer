import {
  SCHEDULE_STATUSES,
  type HandSetStatus,
  type RequiredSetting,
  type ScheduleChange,
  type ScheduleListItem,
  type ScheduleSettingKey,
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

/** A lap time as `m:ss.s`, `1:45.3`; empty when unset. */
export function lapTimeText(ms: number | null): string {
  if (ms === null) return '';
  const tenths = Math.round(ms / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = (tenths % 600) / 10;
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`;
}

/** `1:45.3`, `105.3` or `1:45` as milliseconds; empty is null; anything else undefined (not a lap time). */
export function parseLapTime(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  const match = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(t);
  if (!match) return undefined;
  const minutes = match[1] === undefined ? 0 : Number(match[1]);
  const seconds = Number(match[2]);
  if (match[1] !== undefined && seconds >= 60) return undefined;
  return Math.round((minutes * 60 + seconds) * 1000);
}

/** The off-plan threshold as a share of the stint (A16): `18`; null without a stint length. */
export function thresholdPercent(offPlanMin: number, stintMin: number | null): number | null {
  return stintMin ? Math.round((offPlanMin / stintMin) * 100) : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A UTC time as a `datetime-local` value in the viewer's time zone; empty when unset. */
export function toLocalInput(iso: string | null): string {
  if (iso === null) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `datetime-local` value, read in the viewer's time zone, as UTC ISO; empty is null. */
export function fromLocalInput(value: string): string | null {
  if (value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** A slot boundary: local wall time from the start (`Sat 14:55`), else race-clock offset (`+0:55`). */
export function slotTimeText(startsAt: string | null, minutes: number, timeZone?: string): string {
  if (startsAt === null) return `+${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
  return new Date(Date.parse(startsAt) + minutes * 60_000).toLocaleString('en-GB', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  });
}

/** The banner for each status, and the owner's next step from it (schedule-setup.html). */
export const STATUS_BANNERS: Record<
  ScheduleStatus,
  { title: string; body: string; next?: { label: string; status: HandSetStatus } }
> = {
  draft: {
    title: 'Draft.',
    body: 'You are still building this. The team link works, but signup is not announced yet.',
    next: { label: 'Open signup', status: 'signup_open' },
  },
  signup_open: {
    title: 'Signup is open.',
    body: 'Send the team link. Everyone sets their availability and preferences, then takes stints.',
    next: { label: 'Close signup (Final)', status: 'final' },
  },
  final: {
    title: 'Final.',
    body: 'Signup is closed. You can still edit the plan, and changes are kept in the log.',
    next: { label: 'Reopen signup', status: 'signup_open' },
  },
  live: {
    title: 'Live.',
    body: 'The linked session is running. Every driver who has joined sees it.',
  },
  completed: {
    title: 'Completed.',
    body: 'The race has ended. This schedule is read-only. Copy it to plan the next one.',
  },
};

const SETTING_NAMES: Record<ScheduleSettingKey, string> = {
  name: 'the name',
  event: 'the event',
  startsAt: 'the start',
  durationMin: 'the duration',
  stintMin: 'the stint length',
  lapTimeMs: 'the planned lap time',
  maxStintsInRow: 'max stints in a row',
  minRestMin: 'min rest between turns',
  minStints: 'min stints per driver',
  offPlanMin: 'the off-plan threshold',
  repairThresholdS: 'the repair threshold',
  repairAlerts: 'repair alerts',
};

function settingValueText(key: ScheduleSettingKey, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value !== 'number') return `"${String(value)}"`;
  if (key === 'durationMin' || key === 'stintMin' || key === 'offPlanMin' || key === 'minRestMin') {
    return durationText(value);
  }
  if (key === 'lapTimeMs') return lapTimeText(value);
  if (key === 'repairThresholdS') return durationText(value / 60);
  return String(value);
}

/** What one log entry did, for the history: `set the stint length to 55 min`. */
export function changeText(change: Pick<ScheduleChange, 'kind' | 'target' | 'after'>): string {
  switch (change.kind) {
    case 'created':
      return 'created the schedule';
    case 'copied':
      return 'created it as a copy';
    case 'status':
      return `set the status to ${STATUS_LABELS[change.after as ScheduleStatus] ?? String(change.after)}`;
    case 'member_joined':
      return 'joined';
    case 'member_removed':
      return 'removed a driver';
    case 'setting': {
      const key = change.target as ScheduleSettingKey;
      const name = SETTING_NAMES[key] ?? change.target ?? 'a setting';
      if (change.after === null) return `cleared ${name}`;
      if (key === 'startsAt') return `set the start to ${startText(change.after as string)}`;
      return `set ${name} to ${settingValueText(key, change.after)}`;
    }
    case 'position': {
      const [, slot, role] = (change.target ?? '').split(':');
      return change.after === null
        ? `cleared the ${role} on slot ${slot}`
        : `set the ${role} on slot ${slot}`;
    }
    case 'availability':
      return 'changed their availability';
    case 'preferences':
      return 'changed their preferences';
    case 'alert_lead':
      return `set their alert lead time to ${durationText(change.after as number)}`;
  }
}
