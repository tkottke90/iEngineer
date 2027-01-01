// Endurance race schedules (Docs/Specs/schedule-core.md, schedule-signup.md). The server validates against
// SCHEDULE_LIMITS, and the setup page's steppers stay within them.

import type { DrivingPreferences } from './preferences.js';
import type { CandidateKind, GenerateMode } from './schedule-generate.js';
import type { SuggestionKind } from './schedule-suggest.js';

export const SCHEDULE_STATUSES = ['draft', 'signup_open', 'final', 'live', 'completed'] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

/** The statuses the owner sets by hand (P9). Live and Completed come only from Go Live and End race. */
export const HAND_SET_STATUSES = ['draft', 'signup_open', 'final'] as const;
export type HandSetStatus = (typeof HAND_SET_STATUSES)[number];

/** The schedule list's order (P15): Live, Signup open, Final, Draft, then Completed. */
export const SCHEDULE_STATUS_ORDER: Record<ScheduleStatus, number> = {
  live: 0,
  signup_open: 1,
  final: 2,
  draft: 3,
  completed: 4,
};

/** What the owner sets on the setup page. Times are UTC ISO strings; a rule at null is off (RL1). */
export interface ScheduleSettings {
  name: string;
  event: string | null;
  startsAt: string | null;
  durationMin: number | null;
  stintMin: number | null;
  lapTimeMs: number | null;
  maxStintsInRow: number | null;
  minRestMin: number | null;
  minStints: number | null;
  offPlanMin: number;
  repairThresholdS: number;
  repairAlerts: boolean;
}

export type ScheduleSettingKey = keyof ScheduleSettings;

/** A change to the settings: any of their keys; null clears a nullable one. */
export type ScheduleSettingsPatch = Partial<ScheduleSettings>;

export const SCHEDULE_SETTING_KEYS: readonly ScheduleSettingKey[] = [
  'name',
  'event',
  'startsAt',
  'durationMin',
  'stintMin',
  'lapTimeMs',
  'maxStintsInRow',
  'minRestMin',
  'minStints',
  'offPlanMin',
  'repairThresholdS',
  'repairAlerts',
];

export interface Range {
  min: number;
  max: number;
}

/** The accepted ranges (Docs/Specs/schedule-core.md §2, Validation). Text limits are in characters. */
export const SCHEDULE_LIMITS = {
  nameLength: 80,
  eventLength: 120,
  durationMin: { min: 30, max: 2880 },
  stintMin: { min: 5, max: 360 },
  lapTimeMs: { min: 20_000, max: 1_200_000 },
  maxStintsInRow: { min: 1, max: 20 },
  minRestMin: { min: 1, max: 1440 },
  minStints: { min: 1, max: 50 },
  offPlanMin: { min: 1, max: 120 },
  repairThresholdS: { min: 30, max: 1800 },
  targetStints: { min: 1, max: 50 },
  alertLeadMin: { min: 1, max: 120 },
} as const satisfies Record<string, number | Range>;

export const SCHEDULE_DEFAULTS = {
  name: 'Untitled schedule',
  offPlanMin: 10,
  repairThresholdS: 180,
  repairAlerts: true,
} as const;

/** The settings a plan needs, in the order the list names the first one missing. */
export const REQUIRED_SETTINGS = ['durationMin', 'stintMin', 'lapTimeMs'] as const;
export type RequiredSetting = (typeof REQUIRED_SETTINGS)[number];

/** The required settings that are still unset. */
export function missingSettings(s: Pick<ScheduleSettings, RequiredSetting>): RequiredSetting[] {
  return REQUIRED_SETTINGS.filter((key) => s[key] === null);
}

export interface ScheduleMember {
  userId: number;
  name: string;
  colour: string;
  owner: boolean;
  joinedAt: string;
}

/** A slot's two positions (SU0): one driver, and at most one spotter. */
export const POSITION_ROLES = ['driver', 'spotter'] as const;
export type PositionRole = (typeof POSITION_ROLES)[number];

/** A name set on one position. An empty position is simply absent. */
export interface SchedulePosition {
  slotNo: number;
  role: PositionRole;
  userId: number;
}

/** Hard is "can't", soft is "rather not"; an hour that is open is absent from the map. */
export type AvailabilityLevel = 'soft' | 'hard';

/** A member's availability for one schedule, keyed by UTC hour (`hourKey`). */
export type Availability = Record<string, AvailabilityLevel>;

/** A member as the schedule page sees them, with their own settings for this schedule (R3, R5, PF7). */
export interface ScheduleDetailMember extends ScheduleMember, DrivingPreferences {
  availability: Availability;
  availabilitySet: boolean;
  preferencesSet: boolean;
  alertLeadMin: number;
  /** Out of the fair share (F5): the forecast does not warn about them. */
  fairShareOptOut: boolean;
}

/** The newest change log entry. `by` is null once that account is deleted. */
export interface ScheduleLastEdit {
  by: string | null;
  at: string;
}

export interface ScheduleListItem {
  id: number;
  name: string;
  event: string | null;
  status: ScheduleStatus;
  startsAt: string | null;
  durationMin: number | null;
  stintMin: number | null;
  slotCount: number;
  /** Driver and spotter positions with no name set. */
  openPositions: number;
  /** How many warnings `checkPlan` finds (P14). */
  warnings: number;
  missing: RequiredSetting[];
  roster: ScheduleMember[];
  owner: { userId: number; name: string };
  isOwner: boolean;
  lastEdit: ScheduleLastEdit;
}

/** What the caller may do (Z4), for the page to show only what will work. */
export interface ScheduleCan {
  editSetup: boolean;
  setStatus: boolean;
  removeMember: boolean;
  copy: boolean;
  delete: boolean;
  setPosition: boolean;
  editOwn: boolean;
  /** Generate a plan that fills only the open positions (G12): any member, until Live (G11). */
  generate: boolean;
  /** Regenerate everything except pins (G9, G12): the owner, until Live (G11). */
  regenerate: boolean;
  /** Link, cancel or unlink the session (L1, L3): the owner, before Live. */
  link: boolean;
  /** Go Live (L5): the owner, before Live; the server also needs a linked session. */
  goLive: boolean;
  /** End race (L6): the owner, while Live. */
  endRace: boolean;
}

/** Whether a schedule is tied to its session (Docs/Specs/schedule-session-link.md §1). */
export type ScheduleLinkState = 'none' | 'armed' | 'linked';

/** A schedule's session link, as the schedule page shows it. */
export interface ScheduleLink {
  state: ScheduleLinkState;
  /** The iRacing subsession, once linked: a session key's base. */
  sessionBase: string | null;
  /** The team's car, once found (L2). */
  carIdx: number | null;
  car: { number: string | null; team: string | null } | null;
  /** The newest session of the subsession: its track, type and whether it is still running. */
  session: { key: string; track: string | null; type: string | null; running: boolean } | null;
  /** When armed, the window the owner's next session must start in. */
  window: { from: string; to: string } | null;
}

/** One of the owner's live sessions, to link to now. */
export interface ScheduleLinkChoice {
  sessionBase: string;
  key: string;
  track: string | null;
  type: string | null;
  startedAt: string | null;
}

/** The body of `PUT /schedules/:id/link`: a live session now, or the owner's next on race day. */
export type ScheduleLinkRequest = { sessionBase: string } | { next: true };

export interface ScheduleDetail extends ScheduleSettings {
  id: number;
  status: ScheduleStatus;
  /** The caller's user id: the member whose own settings this page edits (SU11). */
  you: number;
  members: ScheduleDetailMember[];
  positions: SchedulePosition[];
  /** The highest slot that has started: it and every slot before it are locked (Docs/Specs/schedule-locks-pins.md). */
  lockedThrough: number;
  /** Pinned slots: generation and suggestions leave them as they are (Docs/Specs/schedule-locks-pins.md §2). */
  pins: number[];
  /** The plan's own slots once re-timed (Docs/Specs/schedule-replan.md §1); null while they follow the settings. */
  slotPlan: Slot[] | null;
  /** The newest change group's id: how up to date this answer is. */
  lastGroupId: string;
  /** The join link's path, e.g. `/schedule/join/<token>`. */
  invitePath: string;
  can: ScheduleCan;
  lastEdit: ScheduleLastEdit;
  link: ScheduleLink;
}

/** `member` is a member's own settings, which only they may undo. */
export type ScheduleChangeScope = 'setup' | 'plan' | 'member';
export type ScheduleChangeKind =
  | 'created'
  | 'copied'
  | 'setting'
  | 'status'
  | 'member_joined'
  | 'member_removed'
  | 'position'
  | 'availability'
  | 'preferences'
  | 'alert_lead'
  | 'link'
  | 'correction'
  | 'fair_share'
  | 'plan_state'
  | 'pin'
  | 'slot_plan'
  | 'discord';

/** One changed target within a change group: the value it replaced and the value it set. */
export interface ScheduleChange {
  scope: ScheduleChangeScope;
  kind: ScheduleChangeKind;
  target: string | null;
  before: unknown;
  after: unknown;
}

/** What a change group did: an ordinary write, an undo of another group, or a restore of the positions. */
export type ScheduleChangeAction = 'edit' | 'undo' | 'restore' | 'generate' | 'replan';

/** Whether the caller may undo a group now, and if not, why (Docs/Specs/schedule-undo-live.md §2). */
export type ScheduleUndoState = { ok: true } | { ok: false; reason: string };

/**
 * One write to a schedule and every change it made: the unit of undo (Docs/Specs/schedule-undo-live.md §1). Ids are
 * bigints on the server, so strings here.
 */
export interface ScheduleChangeGroup {
  id: string;
  at: string;
  /** The shown name; null once that account is deleted. */
  by: string | null;
  byUserId: number | null;
  scope: ScheduleChangeScope;
  action: ScheduleChangeAction;
  /** An undo: the group it reverts. */
  reverts: string | null;
  /** A restore: the group whose moment the positions went back to. */
  restoreTo: string | null;
  /** A generated plan applied (Docs/Specs/schedule-generate.md §2): the candidate it was. */
  candidate: CandidateKind | SuggestionKind | null;
  undoneBy: { groupId: string; by: string | null } | null;
  entries: ScheduleChange[];
  undo: ScheduleUndoState;
  /** Groups by other people whose values this one replaced (S5). */
  overwrote: { groupId: string; userId: number | null }[];
  /** Groups by other people that replaced this one's values (S5). */
  overwrittenBy: { groupId: string; by: string | null }[];
}

export interface ScheduleChangePage {
  groups: ScheduleChangeGroup[];
  /** Pass as `before` for the next page; null on the last one. */
  next: string | null;
}

/** One stint-sized period of the plan, in minutes from the race start. */
export interface Slot {
  n: number;
  startMin: number;
  endMin: number;
}

/** What the slots are worked out from: the settings, or the plan's own list once re-timed. */
export type SlotSource = Pick<ScheduleSettings, 'durationMin' | 'stintMin'> & {
  /** The plan's own slots after a re-plan (Docs/Specs/schedule-replan.md §1); null until then. */
  slotPlan?: readonly Slot[] | null;
};

/**
 * The plan's slots (P5): its own list once re-timed, else every one the stint length except the last, which is
 * whatever remains.
 */
export function slotsOf(s: SlotSource): Slot[] {
  if (s.slotPlan && s.slotPlan.length > 0) return s.slotPlan.map((slot) => ({ ...slot }));
  const { durationMin, stintMin } = s;
  if (durationMin === null || stintMin === null || durationMin <= 0 || stintMin <= 0) return [];
  const slots: Slot[] = [];
  for (let start = 0, n = 1; start < durationMin; start += stintMin, n++) {
    slots.push({ n, startMin: start, endMin: Math.min(start + stintMin, durationMin) });
  }
  return slots;
}

/**
 * Why a re-timed slot list cannot be the plan, or null when it can (Docs/Specs/schedule-replan.md §1): numbered 1..N
 * in order without overlaps, and nothing driven moves: the slots before `lockedThrough` stay as they are, and the slot
 * under way keeps its start.
 */
export function checkSlotPlan(
  slots: readonly Slot[],
  current: readonly Slot[],
  lockedThrough: number,
): string | null {
  if (slots.length === 0) return 'A plan needs at least one slot';
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i]!;
    if (s.n !== i + 1) return 'Slots must be numbered from 1 without gaps';
    if (!(s.endMin > s.startMin)) return `Slot ${s.n} must end after it starts`;
    if (i > 0 && s.startMin < slots[i - 1]!.endMin)
      return `Slot ${s.n} starts before slot ${s.n - 1} ends`;
  }
  for (let n = 1; n <= lockedThrough; n++) {
    const was = current[n - 1];
    const now = slots[n - 1];
    if (!was) continue;
    if (!now || now.startMin !== was.startMin) return `Slot ${n} has already started`;
    if (n < lockedThrough && now.endMin !== was.endMin) return `Slot ${n} has already been driven`;
  }
  return null;
}

/** The body of `PUT /schedules/:id/positions/:slotNo/:role`: a member, or null to clear the position. */
export interface PositionWrite {
  userId: number | null;
}

/**
 * The body of `POST /schedules/:id/plan` (Docs/Specs/schedule-generate.md §2): the positions a generated candidate
 * changes, and the `lastGroupId` the candidates were made from, so a plan that changed meanwhile is refused.
 */
export interface ApplyPlanRequest {
  mode: GenerateMode;
  candidate: CandidateKind;
  basedOn: string;
  positions: SchedulePosition[];
}

/** Every current position, and the member the write took off the position when it replaced one name with another. */
export interface PositionAnswer {
  positions: SchedulePosition[];
  replaced: number | null;
}

/**
 * The body of `POST /schedules/:id/replan` (Docs/Specs/schedule-replan.md §3): the suggestion applied, the
 * `lastGroupId` it was made from, its whole slot list, and the positions it changes.
 */
export interface ReplanRequest {
  suggestion: SuggestionKind;
  basedOn: string;
  slots: Slot[];
  /** Only the positions it changes; null leaves one open. */
  positions: ReplanPosition[];
}

export interface ReplanPosition {
  slotNo: number;
  role: PositionRole;
  userId: number | null;
}

/** The body of `PUT /schedules/:id/pins/:slotNo` (Docs/Specs/schedule-locks-pins.md §2). */
export interface PinWrite {
  pinned: boolean;
}

/** The body of `PUT /schedules/:id/members/:userId/fair-share` (Docs/Specs/schedule-forecast.md §2). */
export interface FairShareOptOutRequest {
  optOut: boolean;
}

/** The body of `PATCH /schedules/:id/me`: the caller's own settings. Availability is the whole map. */
export interface MySchedulePatch {
  availability?: Availability;
  preferences?: DrivingPreferences;
  alertLeadMin?: number;
}

const HOUR_MS = 3_600_000;

/** The availability key of the UTC hour holding `ms`, e.g. `2027-01-23T19:00:00.000Z`. */
export function hourKey(ms: number): string {
  return new Date(Math.floor(ms / HOUR_MS) * HOUR_MS).toISOString();
}

/** The UTC hours that touch the race window `[startsAt, startsAt + durationMin)`, as availability keys. */
export function raceHours(s: Pick<ScheduleSettings, 'startsAt' | 'durationMin'>): string[] {
  if (s.startsAt === null || s.durationMin === null || s.durationMin <= 0) return [];
  const start = Date.parse(s.startsAt);
  if (Number.isNaN(start)) return [];
  return hoursTouched(start, start + s.durationMin * 60_000);
}

/** The UTC hour keys that `[startMs, endMs)` touches. */
export function hoursTouched(startMs: number, endMs: number): string[] {
  const keys: string[] = [];
  for (let h = Math.floor(startMs / HOUR_MS) * HOUR_MS; h < endMs; h += HOUR_MS) {
    keys.push(new Date(h).toISOString());
  }
  return keys;
}
