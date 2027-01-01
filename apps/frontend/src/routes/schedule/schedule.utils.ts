import {
  parseCorrectionTarget,
  SCHEDULE_SETTING_KEYS,
  SUGGESTION_TITLES,
  SCHEDULE_STATUSES,
  slotsOf,
  type HandSetStatus,
  type Availability,
  type CandidateKind,
  type SuggestionKind,
  type CandidateStats,
  type PlanRule,
  type PlanWarning,
  type ProgressState,
  type Unmet,
  type RequiredSetting,
  type ScheduleChange,
  type ScheduleChangeGroup,
  type ScheduleListItem,
  type SchedulePosition,
  type ScheduleSettingKey,
  type ScheduleSettings,
  type ScheduleSettingsPatch,
  type ScheduleStatus,
} from '@iracing-engineer/types';

// Pure helpers for the Schedule pages (Docs/Specs/schedule-core.md §3, schedule-signup.md §4).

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

/**
 * A repair threshold, stored in seconds: in minutes as the setup editor sets it, by half minutes (`3 min`, `1.5 min`);
 * a value set another way (the API) in minutes and seconds (`50 s`, `1 min 20 s`), never a long fraction.
 */
export function repairThresholdText(seconds: number): string {
  const s = Math.round(seconds);
  if (s % 30 === 0) return `${s / 60} min`;
  const m = Math.floor(s / 60);
  return m === 0 ? `${s % 60} s` : `${durationText(m)} ${s % 60} s`;
}

/** The row's second line: `Daytona road course · 26 stints of 55 min`. */
export function subtitle(item: Pick<ScheduleListItem, 'event' | 'slotCount' | 'stintMin'>): string {
  const event = item.event ?? 'No event chosen';
  if (item.stintMin === null) return `${event} · stint length not set`;
  return `${event} · ${item.slotCount} stints of ${item.stintMin} min`;
}

/** `14:02`, in the viewer's local time. */
export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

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

/** A member's initials: the first letters of their first and last names; a single name, its first two letters. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  // By code point, so an accented or astral first letter is never split in half.
  const letters = (word: string) => Array.from(word);
  const text =
    words.length === 1
      ? letters(words[0]).slice(0, 2).join('')
      : letters(words[0])[0] + letters(words.at(-1)!)[0];
  return text.toUpperCase();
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
  if (key === 'repairThresholdS') return repairThresholdText(value);
  return String(value);
}

const STOP_KIND_TEXT: Record<string, string> = {
  ordinary: 'an ordinary stop',
  driver_change: 'a driver change',
  repair: 'a repair',
};

/** A corrected value that reads without the roster: a slot, a time, a stop's kind. Members' ids are left out. */
function correctedValueText(target: string | null, value: unknown): string | null {
  switch (parseCorrectionTarget(target)?.field) {
    case 'slot':
      return String(value);
    case 'start':
    case 'end':
      return typeof value === 'string' ? clock(value) : null;
    case 'kind':
      return STOP_KIND_TEXT[String(value)] ?? null;
    case 'repair':
      return value === true ? 'a repair' : 'not a repair';
    default:
      return null;
  }
}

/** A member's name by user id; undefined for someone no longer on the roster. */
export type NameOf = (userId: number) => string | undefined;

/** What one log entry did, for the history: `set the stint length to 55 min`. */
export function changeText(
  change: Pick<ScheduleChange, 'kind' | 'target' | 'after'> & { before?: unknown },
  nameOf: NameOf = () => undefined,
): string {
  switch (change.kind) {
    case 'discord':
      return change.after === null ? 'stopped the Discord alerts' : 'chose the alert channel';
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
      const who = (id: unknown) => nameOf(id as number) ?? 'a former member';
      const where = `the ${role} on slot ${slot}`;
      if (change.after === null) {
        return change.before == null
          ? `cleared ${where}`
          : `cleared ${where} (was ${who(change.before)})`;
      }
      return change.before == null
        ? `set ${where} to ${who(change.after)}`
        : `changed ${where} from ${who(change.before)} to ${who(change.after)}`;
    }
    case 'availability':
      return 'changed their availability';
    case 'preferences':
      return 'changed their preferences';
    case 'alert_lead':
      return `set their alert lead time to ${durationText(change.after as number)}`;
    case 'link': {
      const after = (change.after ?? {}) as { state?: string };
      if (after.state === 'armed') return 'set the link to the next session on race day';
      return after.state === 'linked' ? 'linked the session' : 'unlinked the session';
    }
    case 'correction': {
      if (change.after === null) return `put ${targetText(change)} back to telemetry`;
      const value = correctedValueText(change.target, change.after);
      return `corrected ${targetText(change)}${value ? ` to ${value}` : ''}`;
    }
    case 'fair_share':
      return change.after === true
        ? 'opted a driver out of the fair share'
        : 'put a driver back in the fair share';
    case 'plan_state':
      return change.after === 'off'
        ? 'the schedule went off plan'
        : 'the schedule came back on plan';
    case 'pin': {
      const slot = (change.target ?? '').split(':')[1];
      return change.after === true ? `pinned slot ${slot}` : `unpinned slot ${slot}`;
    }
    case 'slot_plan':
      return change.after === null ? 'put the slot times back' : 're-timed the plan';
  }
}

/** What one log entry changed, as a noun: `slot 7's driver`, `the stint length`. */
export function targetText(change: Pick<ScheduleChange, 'kind' | 'target'>): string {
  switch (change.kind) {
    case 'position': {
      const [, slot, role] = (change.target ?? '').split(':');
      return `slot ${slot}'s ${role}`;
    }
    case 'setting':
      return SETTING_NAMES[change.target as ScheduleSettingKey] ?? change.target ?? 'a setting';
    case 'status':
      return 'the status';
    case 'availability':
      return 'their availability';
    case 'preferences':
      return 'their preferences';
    case 'alert_lead':
      return 'their alert lead time';
    case 'correction': {
      const c = parseCorrectionTarget(change.target);
      if (!c) return 'the race record';
      if (c.target === 'stop') return `the stop at ${clock(c.key)}'s ${c.field}`;
      return c.target === 'period' ? `stint ${c.key}'s spotter` : `stint ${c.key}'s ${c.field}`;
    }
    case 'fair_share':
      return 'the fair-share opt-out';
    case 'plan_state':
      return 'the plan state';
    case 'pin':
      return `slot ${(change.target ?? '').split(':')[1]}'s pin`;
    case 'slot_plan':
      return 'the slot times';
    default:
      return 'the schedule';
  }
}

const isClear = (c: ScheduleChange) => c.kind === 'position' && c.after === null;
const more = (n: number) => (n > 0 ? ` and ${n} more` : '');

/**
 * What one change group did, for the history (Docs/Specs/schedule-undo-live.md §3): `set the duration to 4 h,
 * clearing 3 names`, `undid a change to slot 7's driver`, `put the signup back to 14:02 (5 positions)`. `timeOf`
 * gives a restore point's time when the history holds that group.
 */
export function groupText(
  group: Pick<ScheduleChangeGroup, 'action' | 'entries' | 'restoreTo'> &
    Partial<Pick<ScheduleChangeGroup, 'candidate'>>,
  timeOf: (groupId: string) => string | undefined = () => undefined,
  nameOf: NameOf = () => undefined,
): string {
  const [first, ...rest] = group.entries;
  if (!first) return 'changed nothing';
  if (group.action === 'undo') return `undid a change to ${targetText(first)}${more(rest.length)}`;
  if (group.action === 'restore') {
    const when = group.restoreTo === null ? undefined : timeOf(group.restoreTo);
    const n = group.entries.length;
    return `put the signup back to ${when ?? 'an earlier point'} (${n} ${n === 1 ? 'position' : 'positions'})`;
  }
  if (group.action === 'generate') {
    const n = group.entries.length;
    const kind = group.candidate as CandidateKind | null;
    const which = kind && kind in CANDIDATE_TITLES ? `: ${CANDIDATE_TITLES[kind]}` : '';
    return `applied a generated plan${which} (${n} ${n === 1 ? 'position' : 'positions'})`;
  }
  // A way to adjust applied (Docs/Specs/schedule-replan.md §3): its slot times, and the positions it changed.
  if (group.action === 'replan') {
    const kind = group.candidate as SuggestionKind | null;
    const which = kind && kind in SUGGESTION_TITLES ? `: ${SUGGESTION_TITLES[kind]}` : '';
    const n = group.entries.filter((e) => e.kind === 'position').length;
    const people = n > 0 ? ` (${n} ${n === 1 ? 'position' : 'positions'})` : '';
    return `applied a way to adjust${which}${people}`;
  }
  const clears = first.kind === 'setting' ? rest.filter(isClear).length : 0;
  const others = rest.length - clears;
  const clearing = clears > 0 ? `, clearing ${clears} ${clears === 1 ? 'name' : 'names'}` : '';
  return `${changeText(first, nameOf)}${clearing}${more(others)}`;
}

/** Slot numbers as text, runs joined: `slot 7`, `slots 25–27`, `slots 3, 5 and 9–10`. */
export function slotRangeText(slots: readonly number[]): string {
  const sorted = [...new Set(slots)].sort((a, b) => a - b);
  if (sorted.length === 0) return 'no slots';
  const runs: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    runs.push(j === i ? String(sorted[i]) : `${sorted[i]}–${sorted[j]}`);
    i = j + 1;
  }
  const list = runs.length === 1 ? runs[0] : `${runs.slice(0, -1).join(', ')} and ${runs.at(-1)}`;
  return `${sorted.length === 1 ? 'slot' : 'slots'} ${list}`;
}

/** Each rule's name and the id of its place in the rules panel, which a warning links to (RL5). */
export const RULE_NAMES: Record<PlanRule, string> = {
  availability: 'Availability',
  spotterIsDriver: 'Spotter is not the driver',
  maxStintsInRow: 'Max stints in a row',
  minRest: 'Min rest between turns',
  minStints: 'Min stints per driver',
};

export const ruleAnchor = (rule: PlanRule): string => `rule-${rule}`;

type RuleValues = Pick<ScheduleSettings, 'maxStintsInRow' | 'minRestMin' | 'minStints'>;

/** One warning as a sentence (RL5): who, which slots, and the limit they break. */
export function warningText(w: PlanWarning, name: string, rules: RuleValues): string {
  const where = slotRangeText(w.slots);
  switch (w.rule) {
    case 'availability':
      return `${name} is on ${where} but marked those hours as can’t.`;
    case 'spotterIsDriver':
      return `${name} drives and spots ${where}.`;
    case 'maxStintsInRow':
      return `${name} drives ${w.slots.length} stints in a row (${where}); the limit is ${rules.maxStintsInRow}.`;
    case 'minRest':
      return `${name} rests less than ${durationText(rules.minRestMin)} before ${where}.`;
    case 'minStints':
      return `${name} drives fewer than ${rules.minStints} ${rules.minStints === 1 ? 'stint' : 'stints'}.`;
  }
}

export const PROGRESS_LABELS: Record<ProgressState, string> = {
  done: 'Done',
  partly: 'Partly',
  not_started: 'Not started',
};

/** A progress row's tag state, as `statusState` does for statuses: Done is lit, Not started an alert. */
export function progressState(state: ProgressState): 'on' | 'off' | 'alert' {
  return state === 'done' ? 'on' : state === 'partly' ? 'off' : 'alert';
}

/** Laps as text: whole laps rounded down, or `—` without a lap time. */
export const lapsText = (laps: number | null): string =>
  laps === null ? '—' : String(Math.floor(laps));

/** What the plan misses of the caller's preferences, one sentence each (PF4). */
export function unmetText(unmet: Unmet | undefined): string[] {
  if (!unmet) return [];
  const lines: string[] = [];
  if (unmet.target) {
    const { driving, target } = unmet.target;
    lines.push(
      `You drive ${driving} ${driving === 1 ? 'stint' : 'stints'}; your target is ${target}.`,
    );
  }
  if (unmet.outsideHours.length > 0) {
    const where = slotRangeText(unmet.outsideHours);
    const verb = unmet.outsideHours.length === 1 ? 'is' : 'are';
    lines.push(`${where[0].toUpperCase()}${where.slice(1)} ${verb} outside your preferred hours.`);
  }
  return lines;
}

/** An availability hour's label in the viewer's local time: `Sat 13:00`. */
export const hourLabel = (hourKey: string, timeZone?: string): string =>
  slotTimeText(hourKey, 0, timeZone);

/** The confirmation for a change that clears names (spec §4): `This clears 3 names on slots 25–27.` */
export function clearsText(positions: readonly { slotNo: number }[]): string {
  const n = positions.length;
  const where = slotRangeText(positions.map((p) => p.slotNo));
  return `This clears ${n} ${n === 1 ? 'name' : 'names'} on ${where}.`;
}

const NEVER_UNDONE: readonly ScheduleChange['kind'][] = [
  'created',
  'copied',
  'member_joined',
  'member_removed',
  'correction',
  'plan_state',
];

/**
 * A change the system made, not a person (Docs/Specs/schedule-off-plan.md §3): the plan state, which the history shows
 * with no name.
 */
export const isSystemGroup = (group: Pick<ScheduleChangeGroup, 'entries'>): boolean =>
  group.entries.length > 0 && group.entries.every((e) => e.kind === 'plan_state');

/**
 * Whether a group could ever be undone (joins, removals, creating, copying and corrections cannot), so it shows an
 * Undo.
 */
export const canEverUndo = (group: Pick<ScheduleChangeGroup, 'entries'>): boolean =>
  group.entries.length > 0 && group.entries.every((e) => !NEVER_UNDONE.includes(e.kind));

/** The S5 notice's sentence: `Ben replaced your change: slot 7's driver`. */
export function overwriteText(group: Pick<ScheduleChangeGroup, 'by' | 'entries'>): string {
  const [first, ...rest] = group.entries;
  const what = first ? targetText(first) : 'the schedule';
  return `${group.by ?? 'Someone'} replaced your change: ${what}${more(rest.length)}`;
}

/** The browser's IANA time zone, which preferred hours are saved in. */
export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** An availability map limited to the hours of the current race window, since the server refuses the rest. */
export const withinRace = (availability: Availability, hours: readonly string[]): Availability =>
  Object.fromEntries(hours.flatMap((h) => (availability[h] ? [[h, availability[h]]] : [])));

const HOUR_MS = 3_600_000;

/**
 * UTC hour keys as local-time ranges for the settings summary (Docs/Specs/schedule-my-settings.md §2): consecutive hours
 * merge, and a range ends where its last hour ends. `Sat 02:00–05:00, Sat 23:00–Sun 01:00`.
 */
export function hourRanges(keys: readonly string[], timeZone?: string): string {
  const times = [...new Set(keys.map((k) => Date.parse(k)))].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const t of times) {
    const last = runs[runs.length - 1];
    if (last && t === last[1] + HOUR_MS) last[1] = t;
    else runs.push([t, t]);
  }
  return runs
    .map(([from, to]) => {
      const start = hourLabel(new Date(from).toISOString(), timeZone);
      const end = hourLabel(new Date(to + HOUR_MS).toISOString(), timeZone);
      const [startDay] = start.split(' ');
      const [endDay, endTime] = end.split(' ');
      return `${start}–${startDay === endDay ? endTime : end}`;
    })
    .join(', ');
}

const hourText = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Preferred local hours as ranges, joined across midnight: `07:00–12:00, 22:00–02:00`; all 24 are `All day`. */
export function preferredRanges(hours: readonly number[]): string {
  const sorted = [...new Set(hours)].sort((a, b) => a - b);
  if (sorted.length === 24) return 'All day';
  const runs: [number, number][] = [];
  for (const h of sorted) {
    const last = runs[runs.length - 1];
    if (last && h === last[1] + 1) last[1] = h;
    else runs.push([h, h]);
  }
  // A run ending at 23 continues into one starting at 0.
  if (runs.length > 1 && runs[0][0] === 0 && runs[runs.length - 1][1] === 23) {
    const first = runs.shift()!;
    runs[runs.length - 1][1] = first[1];
  }
  return runs.map(([from, to]) => `${hourText(from)}–${hourText((to + 1) % 24)}`).join(', ');
}

/** A schedule's settings, as the Setup drawer's draft starts from them (Docs/Specs/schedule-setup-drawer.md §2). */
export const settingsOf = (d: ScheduleSettings): ScheduleSettings =>
  Object.fromEntries(SCHEDULE_SETTING_KEYS.map((k) => [k, d[k]])) as unknown as ScheduleSettings;

/** The settings the draft changed, so a Save never sends back a value someone else changed meanwhile. */
export function changedFields(
  initial: ScheduleSettings,
  draft: ScheduleSettings,
): ScheduleSettingsPatch {
  return Object.fromEntries(
    SCHEDULE_SETTING_KEYS.filter((k) => draft[k] !== initial[k]).map((k) => [k, draft[k]]),
  ) as ScheduleSettingsPatch;
}

/** The positions on slots that the patched race no longer has (spec §2, Save step 3). */
export function slotsLost<P extends Pick<SchedulePosition, 'slotNo'>>(
  d: Pick<ScheduleSettings, 'durationMin' | 'stintMin'>,
  patch: ScheduleSettingsPatch,
  positions: readonly P[],
): P[] {
  const remaining = slotsOf({ ...d, ...patch }).length;
  return positions.filter((p) => p.slotNo > remaining);
}

/** The summary's stint row: `90 min · 16 stints cover the race`. */
export function stintsText(stintMin: number | null, slots: number): string {
  if (stintMin === null) return 'Not set';
  return slots > 0 ? `${stintMin} min · ${slots} stints cover the race` : `${stintMin} min`;
}

/** The summary's off-plan row: `15 min from the plan (17% of a stint)`. */
export function offPlanText(offPlanMin: number, stintMin: number | null): string {
  const percent = thresholdPercent(offPlanMin, stintMin);
  const base = `${offPlanMin} min from the plan`;
  return percent === null ? base : `${base} (${percent}% of a stint)`;
}

/** The summary's repairs row: `Stops over 3 min · alerts on`. */
export function repairsText(repairThresholdS: number, alerts: boolean): string {
  return `Stops over ${repairThresholdText(repairThresholdS)} · alerts ${alerts ? 'on' : 'off'}`;
}

/** What each generated candidate favours (G2), as its card and the history name it. */
export const CANDIDATE_TITLES: Record<CandidateKind, string> = {
  even: 'Most even laps',
  warnings: 'Fewest warnings',
  preferences: 'Most preferences met',
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A candidate's trade-offs in a line (G2, Docs/Specs/schedule-generate.md §1): how even the laps are, in stints, then
 * its warnings and rather-not hours, then the targets it meets.
 */
export function candidateSummary(
  stats: CandidateStats,
  settings: Pick<ScheduleSettings, 'stintMin' | 'lapTimeMs'>,
): string {
  const parts: string[] = [];
  const { stintMin, lapTimeMs } = settings;
  if (stats.lapSpread !== null && stintMin !== null && lapTimeMs !== null) {
    const stints = stats.lapSpread / ((stintMin * 60_000) / lapTimeMs);
    parts.push(
      stints < 0.05
        ? 'Everyone drives the same laps.'
        : stints <= 1.05
          ? 'Everyone drives within one stint of each other.'
          : `Laps differ by up to ${Math.round(stints)} stints.`,
    );
  }
  if (stats.warnings === 0 && stats.ratherNot === 0) {
    parts.push('No warnings.');
  } else {
    const bits = [
      stats.warnings > 0 ? count(stats.warnings, 'warning') : '',
      stats.ratherNot > 0 ? `uses ${count(stats.ratherNot, 'rather-not hour')}` : '',
    ].filter(Boolean);
    const line = bits.join(' and ');
    parts.push(`${line.charAt(0).toUpperCase()}${line.slice(1)}.`);
  }
  if (stats.targetsMet.of > 0) {
    parts.push(`Meets ${stats.targetsMet.met} of ${count(stats.targetsMet.of, 'target')}.`);
  }
  return parts.join(' ');
}
