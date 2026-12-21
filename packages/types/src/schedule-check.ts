// The plan checker (Docs/Specs/schedule-signup.md §2): the only place the rules are checked. The browser runs it on
// every tap, the server for the schedule list. It is pure and uses whole-number arithmetic until the final rounding,
// so both sides agree.

import type { DrivingPreferences } from './preferences.js';
import {
  hoursTouched,
  slotsOf,
  type Availability,
  type PositionRole,
  type SchedulePosition,
  type ScheduleSettings,
  type Slot,
  type SlotSource,
} from './schedules.js';

export interface PlanMember extends DrivingPreferences {
  userId: number;
  availability: Availability;
  availabilitySet: boolean;
  preferencesSet: boolean;
}

export interface PlanInput {
  settings: Pick<
    ScheduleSettings,
    | 'startsAt'
    | 'durationMin'
    | 'stintMin'
    | 'lapTimeMs'
    | 'maxStintsInRow'
    | 'minRestMin'
    | 'minStints'
  > &
    Pick<SlotSource, 'slotPlan'>;
  /** The roster. */
  members: readonly PlanMember[];
  positions: readonly SchedulePosition[];
}

/** The checks, in the order warnings are listed. */
export const PLAN_RULES = [
  'availability',
  'spotterIsDriver',
  'maxStintsInRow',
  'minRest',
  'minStints',
] as const;
export type PlanRule = (typeof PLAN_RULES)[number];

/** A broken rule or a hard-availability conflict. It only warns (G5); the page writes the sentence (RL5). */
export interface PlanWarning {
  rule: PlanRule;
  userId: number;
  slots: number[];
}

/** A position held against the holder's soft availability ("rather not"). */
export interface PlanNote {
  userId: number;
  slotNo: number;
  role: PositionRole;
}

/** One or more consecutive slots with the same driver. */
export interface Turn {
  userId: number;
  slots: number[];
}

export interface MemberTotals {
  userId: number;
  driving: number;
  spotting: number;
  /** Unrounded; null without a lap time. */
  projectedLaps: number | null;
  target: number | null;
}

/** The planning fair share (P8). The roster count stands in for the session's registered drivers. */
export interface FairShare {
  lapTotal: number;
  laps: number;
  driverCount: number;
  standIn: true;
}

/** What the plan misses of one member's preferences (PF4). Information only. */
export interface Unmet {
  userId: number;
  target: { driving: number; target: number } | null;
  /** Driving slots that touch a local hour the member did not prefer. */
  outsideHours: number[];
}

export type ProgressState = 'done' | 'partly' | 'not_started';

export interface PlanCheck {
  slots: Slot[];
  turns: Turn[];
  warnings: PlanWarning[];
  notes: PlanNote[];
  totals: MemberTotals[];
  fairShare: FairShare | null;
  unmet: Unmet[];
  progress: { userId: number; state: ProgressState }[];
  openPositions: number;
}

const MINUTE_MS = 60_000;
const QUARTER_MS = 15 * MINUTE_MS;

const positionKey = (slotNo: number, role: PositionRole) => `${slotNo}:${role}`;

export function checkPlan(input: PlanInput): PlanCheck {
  const { settings, members } = input;
  const slots = slotsOf(settings);
  const roster = new Set(members.map((m) => m.userId));

  const holders = new Map<string, number>();
  for (const p of input.positions) {
    if (p.slotNo >= 1 && p.slotNo <= slots.length && roster.has(p.userId)) {
      holders.set(positionKey(p.slotNo, p.role), p.userId);
    }
  }
  const holderOf = (slotNo: number, role: PositionRole) => holders.get(positionKey(slotNo, role));

  const turns = turnsOf(slots, (n) => holderOf(n, 'driver'));
  const start = settings.startsAt === null ? NaN : Date.parse(settings.startsAt);
  const slotRange = (s: Slot): [number, number] => [
    start + s.startMin * MINUTE_MS,
    start + s.endMin * MINUTE_MS,
  ];

  const warnings: PlanWarning[] = [];
  const notes: PlanNote[] = [];

  // Availability (R4, SU10): the worst level of any UTC hour the slot touches, for drivers and spotters alike.
  if (!Number.isNaN(start)) {
    const hard = new Map<number, Set<number>>();
    const byId = new Map(members.map((m) => [m.userId, m]));
    for (const s of slots) {
      const hours = hoursTouched(...slotRange(s));
      for (const role of ['driver', 'spotter'] as const) {
        const userId = holderOf(s.n, role);
        if (userId === undefined) continue;
        const { availability } = byId.get(userId)!;
        const levels = hours.map((h) => availability[h]);
        if (levels.includes('hard')) {
          if (!hard.has(userId)) hard.set(userId, new Set());
          hard.get(userId)!.add(s.n);
        } else if (levels.includes('soft')) {
          notes.push({ userId, slotNo: s.n, role });
        }
      }
    }
    for (const [userId, set] of hard)
      warnings.push({ rule: 'availability', userId, slots: [...set] });
  }

  // A spotter is never the driver of the same slot (RL2): always on.
  const doubled = new Map<number, number[]>();
  for (const s of slots) {
    const driver = holderOf(s.n, 'driver');
    if (driver !== undefined && driver === holderOf(s.n, 'spotter')) {
      doubled.set(driver, [...(doubled.get(driver) ?? []), s.n]);
    }
  }
  for (const [userId, list] of doubled)
    warnings.push({ rule: 'spotterIsDriver', userId, slots: list });

  const { maxStintsInRow, minRestMin, minStints } = settings;
  if (maxStintsInRow !== null) {
    for (const t of turns) {
      if (t.slots.length > maxStintsInRow)
        warnings.push({ rule: 'maxStintsInRow', userId: t.userId, slots: t.slots });
    }
  }

  // Rest is measured between a driver's turns, from the end of one to the start of the next.
  if (minRestMin !== null) {
    const lastTurn = new Map<number, Turn>();
    for (const t of turns) {
      const before = lastTurn.get(t.userId);
      if (before) {
        const gap =
          slots[t.slots[0] - 1].startMin - slots[before.slots[before.slots.length - 1] - 1].endMin;
        if (gap < minRestMin)
          warnings.push({ rule: 'minRest', userId: t.userId, slots: [t.slots[0]] });
      }
      lastTurn.set(t.userId, t);
    }
  }

  const drivingOf = (userId: number) => slots.filter((s) => holderOf(s.n, 'driver') === userId);
  if (minStints !== null) {
    for (const m of members) {
      if (drivingOf(m.userId).length < minStints)
        warnings.push({ rule: 'minStints', userId: m.userId, slots: [] });
    }
  }

  warnings.forEach((w) => w.slots.sort((a, b) => a - b));
  warnings.sort(
    (a, b) =>
      PLAN_RULES.indexOf(a.rule) - PLAN_RULES.indexOf(b.rule) ||
      (a.slots[0] ?? 0) - (b.slots[0] ?? 0) ||
      a.userId - b.userId,
  );
  notes.sort((a, b) => a.slotNo - b.slotNo || a.role.localeCompare(b.role) || a.userId - b.userId);

  const { lapTimeMs } = settings;
  const totals: MemberTotals[] = members.map((m) => {
    const driving = drivingOf(m.userId);
    const minutes = driving.reduce((sum, s) => sum + s.endMin - s.startMin, 0);
    return {
      userId: m.userId,
      driving: driving.length,
      spotting: slots.filter((s) => holderOf(s.n, 'spotter') === m.userId).length,
      projectedLaps: lapTimeMs === null ? null : (minutes * MINUTE_MS) / lapTimeMs,
      target: m.targetStints,
    };
  });

  const fairShare = fairShareOf(settings, members.length);

  const unmet: Unmet[] = [];
  for (const m of members) {
    const driving = drivingOf(m.userId);
    const target =
      m.targetStints !== null && driving.length !== m.targetStints
        ? { driving: driving.length, target: m.targetStints }
        : null;
    const outsideHours =
      Number.isNaN(start) || m.preferredHours.length === 0 || m.timeZone === null
        ? []
        : outsidePreferred(driving, slotRange, m.preferredHours, m.timeZone);
    if (target !== null || outsideHours.length > 0)
      unmet.push({ userId: m.userId, target, outsideHours });
  }

  const holds = new Set(holders.values());
  const progress = members.map((m) => {
    const done = [holds.has(m.userId), m.availabilitySet, m.preferencesSet].filter(Boolean).length;
    const state: ProgressState = done === 3 ? 'done' : done === 0 ? 'not_started' : 'partly';
    return { userId: m.userId, state };
  });

  return {
    slots,
    turns,
    warnings,
    notes,
    totals,
    fairShare,
    unmet,
    progress,
    openPositions: slots.length * 2 - holders.size,
  };
}

/** The fair share in planning (P8): the roster count stands in for the session's drivers. */
export function fairShareOf(
  settings: Pick<ScheduleSettings, 'durationMin' | 'lapTimeMs'>,
  driverCount: number,
): FairShare | null {
  const { durationMin, lapTimeMs } = settings;
  if (durationMin === null || lapTimeMs === null || driverCount === 0) return null;
  return {
    lapTotal: (durationMin * MINUTE_MS) / lapTimeMs,
    // CEILING(lapTotal / driverCount × 0.25), as one integer division so rounding cannot push it up.
    laps: Math.ceil((durationMin * MINUTE_MS) / (lapTimeMs * driverCount * 4)),
    driverCount,
    standIn: true,
  };
}

/** Runs of consecutive slots with one driver. An empty driver position ends a run. */
export function turnsOf(
  slots: readonly Pick<Slot, 'n'>[],
  driverOf: (n: number) => number | undefined,
): Turn[] {
  const turns: Turn[] = [];
  let current: Turn | null = null;
  for (const s of slots) {
    const userId = driverOf(s.n);
    if (userId === undefined) {
      current = null;
    } else if (current && current.userId === userId) {
      current.slots.push(s.n);
    } else {
      current = { userId, slots: [s.n] };
      turns.push(current);
    }
  }
  return turns;
}

const hourFormats = new Map<string, Intl.DateTimeFormat>();

/** The hour (0–23) on the clock in `timeZone` at `ms`. */
function localHour(ms: number, timeZone: string): number {
  let format = hourFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' });
    hourFormats.set(timeZone, format);
  }
  return Number(format.formatToParts(ms).find((p) => p.type === 'hour')!.value);
}

/**
 * @internal Shared with the plan generator (`schedule-generate.ts`), which reads it once per member.
 *
 * The slots that touch a local hour outside `preferred`. Every zone's offset is a multiple of 15 minutes, so reading
 * the clock at each quarter hour the slot covers finds every local hour it touches.
 */
export function outsidePreferred(
  driving: readonly Slot[],
  rangeOf: (s: Slot) => [number, number],
  preferred: readonly number[],
  timeZone: string,
): number[] {
  const wanted = new Set(preferred);
  try {
    return driving
      .filter((s) => {
        const [from, to] = rangeOf(s);
        for (let t = Math.floor(from / QUARTER_MS) * QUARTER_MS; t < to; t += QUARTER_MS) {
          if (!wanted.has(localHour(t, timeZone))) return true;
        }
        return false;
      })
      .map((s) => s.n);
  } catch {
    return []; // an unknown zone: no hours can be read, so none are reported
  }
}
