// Endurance race schedules (Docs/Specs/schedule-core.md, schedule-signup.md). The server validates against
// SCHEDULE_LIMITS, and the setup page's steppers stay within them.

import type { DrivingPreferences } from './preferences.js';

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
}

export interface ScheduleDetail extends ScheduleSettings {
  id: number;
  status: ScheduleStatus;
  /** The caller's user id: the member whose own settings this page edits (SU11). */
  you: number;
  members: ScheduleDetailMember[];
  positions: SchedulePosition[];
  /** The join link's path, e.g. `/schedule/join/<token>`. */
  invitePath: string;
  can: ScheduleCan;
  lastEdit: ScheduleLastEdit;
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
  | 'alert_lead';

export interface ScheduleChange {
  /** A bigint on the server, so a string here. */
  id: string;
  at: string;
  by: string | null;
  scope: ScheduleChangeScope;
  kind: ScheduleChangeKind;
  target: string | null;
  before: unknown;
  after: unknown;
}

export interface ScheduleChangePage {
  changes: ScheduleChange[];
  /** Pass as `before` for the next page; null on the last one. */
  next: string | null;
}

/** One stint-sized period of the plan, in minutes from the race start. */
export interface Slot {
  n: number;
  startMin: number;
  endMin: number;
}

/** The plan's slots (P5): every one the stint length, except the last, which is whatever remains. */
export function slotsOf(s: Pick<ScheduleSettings, 'durationMin' | 'stintMin'>): Slot[] {
  const { durationMin, stintMin } = s;
  if (durationMin === null || stintMin === null || durationMin <= 0 || stintMin <= 0) return [];
  const slots: Slot[] = [];
  for (let start = 0, n = 1; start < durationMin; start += stintMin, n++) {
    slots.push({ n, startMin: start, endMin: Math.min(start + stintMin, durationMin) });
  }
  return slots;
}

/** The body of `PUT /schedules/:id/positions/:slotNo/:role`: a member, or null to clear the position. */
export interface PositionWrite {
  userId: number | null;
}

/** Every current position, and the member the write took off the position when it replaced one name with another. */
export interface PositionAnswer {
  positions: SchedulePosition[];
  replaced: number | null;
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
