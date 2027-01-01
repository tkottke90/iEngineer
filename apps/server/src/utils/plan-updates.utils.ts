import type { ScheduleAlertRow } from '../dao/schedule-alerts.dao.js';
import { overrunning, type AlertSlot, type AlertSource } from './schedule-alerts.utils.js';

// What a schedule's team has not yet heard (Docs/Specs/discord-plan-alerts.md §1, §2): the plan as it stands compared
// with a snapshot of what they were last told, as a pure function.

export type Role = 'driver' | 'spotter';

/** What the team was last told (`schedules.announced`). */
export interface Announced {
  /** When the last update was posted. */
  at: string | null;
  /** Set by a failed post: nothing is tried before it. */
  retryAfter: string | null;
  slots: Record<string, { driver: number | null; spotter: number | null; start: string | null }>;
  offTold: boolean;
  /** Since when the schedule has been back on plan. */
  onSince: string | null;
  /** Drivers told they are short of fair share, before the race and during it. */
  fairPlan: number[];
  fairRace: number[];
  /** Since when each driver has been short in the race. */
  shortSince: Record<string, string>;
}

export interface Shortfall {
  userId: number;
  laps: number;
  needed: number;
}

export interface PlanUpdateInput {
  snapshot: Announced | null;
  positions: readonly { slotNo: number; role: string; userId: number }[];
  /** The slots at the times `source` gives; none without a clock. */
  slots: readonly AlertSlot[];
  source: AlertSource;
  raceStarted: boolean;
  /** Null unless the schedule is Live and its times can be believed. */
  off: { state: 'on' | 'off'; driftMin: number | null; stoppedSince: number | null } | null;
  planShort: readonly Shortfall[];
  /** The race forecast's fair share warnings. */
  raceShort: readonly Shortfall[];
  offPlanMin: number;
  lastEditAt: number | null;
  /** Part 1's alerts, and each member's lead time: a move it announces is not repeated here. */
  turnAlerts: readonly ScheduleAlertRow[];
  leadMinOf: (userId: number) => number;
  now: number;
}

export type NewsItem =
  | { type: 'gained' | 'lost'; role: Role; slotNo: number; start: number | null }
  | { type: 'moved'; role: Role; slotNo: number; from: number; to: number }
  | { type: 'short'; laps: number; needed: number; race: boolean };

export interface News {
  off: { driftMin: number | null; stoppedMin: number | null } | null;
  members: { userId: number; items: NewsItem[] }[];
}

export interface PlanUpdate {
  news: News | null;
  /** What to store once `news` is posted. */
  sent: Announced;
  /** What to store otherwise: the clocks move on, and nothing counts as told. */
  kept: Announced;
}

const MINUTE_MS = 60_000;
export const QUIET_MS = 2 * MINUTE_MS;
export const SPACING_MS = 10 * MINUTE_MS;
export const SHORT_FOR_MS = 10 * MINUTE_MS;
export const ON_PLAN_FOR_MS = 10 * MINUTE_MS;

const ROLES: readonly Role[] = ['driver', 'spotter'];

const iso = (ms: number) => new Date(ms).toISOString();

/** The plan as it stands, in the snapshot's shape. */
function current(input: PlanUpdateInput): Announced['slots'] {
  const starts = new Map(input.slots.map((s) => [s.slotNo, s.start]));
  const plan: Announced['slots'] = {};
  for (const p of input.positions) {
    const start = starts.get(p.slotNo);
    plan[p.slotNo] ??= {
      driver: null,
      spotter: null,
      start: start === undefined ? null : iso(start),
    };
    plan[p.slotNo]![p.role as Role] = p.userId;
  }
  return plan;
}

const empty = (slots: Announced['slots']): Announced => ({
  at: null,
  retryAfter: null,
  slots,
  offTold: false,
  onSince: null,
  fairPlan: [],
  fairRace: [],
  shortSince: {},
});

export function planUpdate(input: PlanUpdateInput): PlanUpdate {
  const { now } = input;
  const plan = current(input);
  const told = input.snapshot ?? empty(plan);
  const kept: Announced = {
    ...told,
    slots: { ...told.slots },
    shortSince: { ...told.shortSince },
  };
  const members = new Map<number, NewsItem[]>();
  const add = (userId: number, item: NewsItem) =>
    members.set(userId, [...(members.get(userId) ?? []), item]);

  // Before a race session is linked every slot reads as ahead, so the clock says which have started.
  const started = new Set(
    input.slots.filter((s) => s.state !== 'ahead' || s.start <= now).map((s) => s.slotNo),
  );
  /** Slots whose start stays as announced: moved too little, or held. */
  const unmoved = new Map<string, string>();
  const slotNos = new Set([...Object.keys(told.slots), ...Object.keys(plan)]);
  for (const key of slotNos) {
    const slotNo = Number(key);
    const was = told.slots[key];
    const is = plan[key];
    if (started.has(slotNo)) continue;
    const start = is?.start ? Date.parse(is.start) : null;
    let reassigned = false;
    for (const role of ROLES) {
      const before = was?.[role] ?? null;
      const after = is?.[role] ?? null;
      if (before === after) continue;
      reassigned = true;
      const from = was?.start ? Date.parse(was.start) : null;
      if (before !== null) add(before, { type: 'lost', role, slotNo, start: from });
      if (after !== null) add(after, { type: 'gained', role, slotNo, start });
    }
    if (!was || !is || start === null) continue;
    // A start nobody was told is taken as read.
    if (was.start === null) {
      kept.slots[key] = { ...was, start: is.start };
      continue;
    }
    const from = Date.parse(was.start);
    const sliding = input.source === 'held' || overrunning(input.slots, input.source, now);
    if (sliding || Math.abs(start - from) <= input.offPlanMin * MINUTE_MS) {
      // A slot that changed hands was just announced at its current time.
      if (!reassigned) unmoved.set(key, was.start);
      continue;
    }
    // Only those who keep their place: whoever is new to the slot has just been told its time.
    const staying = ROLES.filter((role) => is[role] !== null && was[role] === is[role]);
    const untold = staying.filter(
      (role) => role !== 'driver' || !saidByTurnAlert(input, is.driver!, slotNo, start),
    );
    for (const role of untold) {
      add(is[role]!, { type: 'moved', role, slotNo, from, to: start });
    }
    // With nothing left for an update to say, the turn alert's word is taken as told.
    if (!reassigned && untold.length === 0) kept.slots[key] = { ...was, start: is.start };
  }

  const fairPlan = new Set(told.fairPlan);
  if (!input.raceStarted) {
    for (const short of input.planShort) {
      if (fairPlan.has(short.userId)) continue;
      fairPlan.add(short.userId);
      add(short.userId, { type: 'short', laps: short.laps, needed: short.needed, race: false });
    }
  }

  const fairRace = new Set(told.fairRace);
  // "Without a break": a stretch nobody could check, a stop or a dropout, starts the clock again.
  if (input.raceStarted && input.source !== 'live') kept.shortSince = {};
  if (input.raceStarted && input.source === 'live') {
    const shortNow = new Set(input.raceShort.map((s) => String(s.userId)));
    for (const userId of Object.keys(kept.shortSince)) {
      if (!shortNow.has(userId)) delete kept.shortSince[userId];
    }
    for (const short of input.raceShort) {
      const since = (kept.shortSince[short.userId] ??= iso(now));
      if (fairRace.has(short.userId) || now - Date.parse(since) < SHORT_FOR_MS) continue;
      fairRace.add(short.userId);
      add(short.userId, { type: 'short', laps: short.laps, needed: short.needed, race: true });
    }
  }

  if (input.off?.state === 'on') {
    kept.onSince ??= iso(now);
    if (now - Date.parse(kept.onSince) >= ON_PLAN_FOR_MS) kept.offTold = false;
  } else if (input.off) {
    kept.onSince = null;
  }
  const offDue = input.off?.state === 'off' && !kept.offTold;

  const due =
    (offDue || members.size > 0) &&
    (told.retryAfter === null || now >= Date.parse(told.retryAfter)) &&
    (offDue ||
      ((input.lastEditAt === null || now - input.lastEditAt >= QUIET_MS) &&
        (told.at === null || now - Date.parse(told.at) >= SPACING_MS)));

  const slots: Announced['slots'] = {};
  for (const [key, slot] of Object.entries(plan)) {
    slots[key] = { ...slot, start: unmoved.get(key) ?? slot.start };
  }
  // A started slot is never news again; keep it as it was told.
  for (const slotNo of started) {
    const was = told.slots[slotNo];
    if (was) slots[slotNo] = was;
  }

  return {
    news: due
      ? {
          off: offDue
            ? {
                driftMin: input.off!.driftMin,
                stoppedMin:
                  input.off!.stoppedSince === null
                    ? null
                    : Math.round((now - input.off!.stoppedSince) / MINUTE_MS),
              }
            : null,
          members: [...members].map(([userId, items]) => ({ userId, items })),
        }
      : null,
    sent: {
      ...kept,
      at: iso(now),
      retryAfter: null,
      slots,
      offTold: kept.offTold || offDue,
      fairPlan: [...fairPlan],
      fairRace: [...fairRace],
    },
    kept,
  };
}

/** Part 1 has alerted this driver about the slot, or is about to: it says when the turn moves. */
function saidByTurnAlert(
  input: PlanUpdateInput,
  userId: number,
  slotNo: number,
  start: number,
): boolean {
  return (
    start - input.now <= input.leadMinOf(userId) * MINUTE_MS ||
    input.turnAlerts.some(
      (a) =>
        a.kind === 'turn' &&
        a.userId === userId &&
        a.sentAt !== null &&
        a.replacedAt === null &&
        a.slots.includes(slotNo),
    )
  );
}
