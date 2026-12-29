// The race's forecast (Docs/Specs/schedule-forecast.md §1): the plan re-projected from what happened. Pure, so the
// server serves it and re-planning (5c) can preview a plan that is not saved. Times are ISO strings, as they travel.

import { turnsOf } from './schedule-check.js';
import { planStateOf, type SchedulePlanState } from './schedule-plan-state.js';
import type { ScheduleActuals } from './schedule-actuals.js';
import {
  hoursTouched,
  slotsOf,
  type Availability,
  type ScheduleSettings,
  type SchedulePosition,
  type SlotSource,
} from './schedules.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** Laps averaged for the working lap time (T8), and the fewest that count as observed. */
const PACE_WINDOW = 10;
const PACE_MIN = 3;
/** Shorter than this, the time left before the race end is no slot worth adding (A9). */
const MIN_ADDED_MS = MINUTE_MS;

/** A lap of the team's car in the Race session. `validForPace` already excludes in-, out-, pit and caution laps. */
export interface ForecastLap {
  lap: number;
  lapTimeMs: number | null;
  validForPace: boolean;
  completedAt: string;
}

export interface ForecastMember {
  userId: number;
  name: string;
  availability: Availability;
  fairShareOptOut: boolean;
}

export interface ForecastInput {
  settings: Pick<
    ScheduleSettings,
    'startsAt' | 'durationMin' | 'stintMin' | 'lapTimeMs' | 'offPlanMin'
  > &
    Pick<SlotSource, 'slotPlan'>;
  members: readonly ForecastMember[];
  positions: readonly SchedulePosition[];
  /** What happened, or null before a Race session. */
  actuals: ScheduleActuals | null;
  laps: readonly ForecastLap[];
  /** The Race session's start and the race's fixed end (A9); null before a Race session. */
  race: { startedAt: string; endAt: string; endSource: 'session' | 'plan' } | null;
  /** End race was pressed: nothing more will happen. */
  ended: boolean;
  now: string;
}

export type ForecastSlotState = 'done' | 'running' | 'ahead' | 'added' | 'dropped';

export interface ForecastSlot {
  slotNo: number;
  state: ForecastSlotState;
  /** The plan's driver and spotter for the slot; none on an added slot. */
  driverId: number | null;
  spotterId: number | null;
  plannedStart: string | null;
  start: string;
  end: string;
  /** Forecast start minus planned start, in whole minutes; null without a planned start. */
  diffMin: number | null;
}

export interface ForecastDriver {
  /** Null for someone who drove the car but is not on the roster. */
  userId: number | null;
  name: string;
  lapsNow: number;
  projected: number;
  needed: number;
  /** Race hours still ahead not marked unavailable; null for someone not on the roster. */
  availableH: number | null;
  optedOut: boolean;
  warning: boolean;
}

/** `GET /schedules/:id/forecast` (Docs/Specs/schedule-forecast.md §3). */
export interface ScheduleForecast {
  /** `plan` before a Race session: the plan's own times and lap time. */
  basis: 'plan' | 'race';
  /** The Race session's start, else the plan's: where the race clock counts from. */
  raceStart: string;
  /** With neither a start time nor a Race session, times count from 1970-01-01T00:00Z: the race clock. */
  raceEnd: { at: string; source: 'session' | 'plan' };
  /** Null when neither observed laps nor a planned lap time give one. */
  lapTime: { workingMs: number | null; source: 'observed' | 'planned'; averageMs: number | null };
  projectedLaps: number;
  slots: ForecastSlot[];
  nextTurn: { driverId: number; slotNo: number; start: string } | null;
  members: { userId: number; nextDrive: string | null; nextSpot: string | null }[];
  /** On or off plan, with the incidents' costs (Docs/Specs/schedule-off-plan.md §2). */
  plan: SchedulePlanState;
  fairShare: {
    /** Null without a lap time to project the team's laps with. */
    value: number | null;
    driverCount: number;
    /** The roster stands in for the drivers the team registered, which the game does not expose. */
    standIn: boolean;
    drivers: ForecastDriver[];
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The working lap time (T8): the mean of the last laps valid for pace, or null with too few of them. */
function observedLapMs(laps: readonly ForecastLap[]): number | null {
  const valid = laps
    .filter((l) => l.validForPace && l.lapTimeMs !== null && l.lapTimeMs > 0)
    .sort((a, b) => a.lap - b.lap)
    .slice(-PACE_WINDOW);
  if (valid.length < PACE_MIN) return null;
  return valid.reduce((sum, l) => sum + l.lapTimeMs!, 0) / valid.length;
}

export function forecastOf(input: ForecastInput): ScheduleForecast {
  const { settings, actuals, race } = input;
  const planned = slotsOf(settings);
  const anchor = settings.startsAt === null ? null : Date.parse(settings.startsAt);
  const nowMs = Date.parse(input.now);

  // The window the forecast fills: the Race session's, else the plan's (race clock from 0 without a start time).
  const startMs = race ? Date.parse(race.startedAt) : (anchor ?? 0);
  const endMs = race ? Date.parse(race.endAt) : startMs + (settings.durationMin ?? 0) * MINUTE_MS;

  const observed = race ? observedLapMs(input.laps) : null;
  const working = observed ?? settings.lapTimeMs;
  // A slot is planned as laps; at the working lap time it lasts longer or shorter (F6).
  const slotLaps =
    settings.stintMin !== null && settings.lapTimeMs !== null && settings.lapTimeMs > 0
      ? (settings.stintMin * MINUTE_MS) / settings.lapTimeMs
      : null;
  const slotMs =
    slotLaps !== null && working !== null
      ? slotLaps * working
      : (settings.stintMin ?? 0) * MINUTE_MS;

  const periods = race ? (actuals?.periods ?? []) : [];
  const byDriverLaps = race ? (actuals?.lapsByDriver ?? []) : [];
  const lapsDone = byDriverLaps.reduce((sum, d) => sum + d.laps, 0);
  // The overall average (§2): pit time included. Before the first lap, the planned lap time.
  const averageMs = lapsDone > 0 ? Math.max(0, nowMs - startMs) / lapsDone : settings.lapTimeMs;
  let projectedLaps: number;
  if (!race) {
    // The plan's own total: the race at the planned lap time.
    projectedLaps =
      settings.lapTimeMs !== null && settings.lapTimeMs > 0
        ? Math.floor((endMs - startMs) / settings.lapTimeMs)
        : 0;
  } else if (input.ended || averageMs === null || averageMs <= 0) {
    projectedLaps = lapsDone;
  } else {
    projectedLaps = Math.floor(lapsDone + Math.max(0, endMs - nowMs) / averageMs);
  }

  const holder = new Map(input.positions.map((p) => [`${p.slotNo}:${p.role}`, p.userId]));
  const plannedStartOf = (n: number): number | null => {
    const slot = planned.find((s) => s.n === n);
    return slot && anchor !== null ? anchor + slot.startMin * MINUTE_MS : null;
  };
  const slots: ForecastSlot[] = [];
  const push = (
    n: number,
    state: ForecastSlotState,
    start: number,
    end: number,
    droveId?: number | null,
  ) => {
    const plannedStart = state === 'added' ? null : plannedStartOf(n);
    slots.push({
      slotNo: n,
      state,
      driverId: state === 'added' ? null : (droveId ?? holder.get(`${n}:driver`) ?? null),
      spotterId: state === 'added' ? null : (holder.get(`${n}:spotter`) ?? null),
      plannedStart: plannedStart === null ? null : iso(plannedStart),
      start: iso(start),
      end: iso(end),
      diffMin: plannedStart === null ? null : Math.round((start - plannedStart) / MINUTE_MS),
    });
  };

  // What happened: slots matched to running periods (T13, with corrections). A slot a correction skipped holds none.
  let cursor = startMs;
  const lastDriven = periods.reduce((max, p) => Math.max(max, p.slotNo), 0);
  const openStop = actuals?.stops.find((s) => s.exitedAt === null);
  for (let n = 1; n <= lastDriven; n++) {
    const period = periods.find((p) => p.slotNo === n);
    if (!period) {
      push(n, 'dropped', cursor, cursor);
      continue;
    }
    const start = Date.parse(period.startedAt);
    let end: number;
    if (period.running && !input.ended) {
      const lapsLeft = slotLaps === null ? null : Math.max(0, slotLaps - period.laps);
      const driving =
        lapsLeft !== null && working !== null
          ? lapsLeft * working
          : Math.max(0, start + slotMs - nowMs);
      // A stop under way holds the car for the game's repair time left, else moves with the clock (RT7).
      const wait = (openStop?.repair?.leftS ?? 0) * 1000;
      end = Math.min(endMs, nowMs + driving + wait);
    } else {
      end = period.endedAt === null ? nowMs : Date.parse(period.endedAt);
    }
    const state = period.running && !input.ended ? 'running' : 'done';
    push(n, state, start, end, period.driver?.userId);
    cursor = Math.max(cursor, end);
  }

  // What is ahead, chained from there. The race end is fixed (A9): the slot crossing it is shortened, later ones are
  // dropped, and time left over gets slots with no driver.
  const lastPlanned = planned.length;
  for (let n = lastDriven + 1; n <= lastPlanned; n++) {
    if (input.ended || cursor >= endMs) {
      push(n, 'dropped', Math.min(cursor, endMs), Math.min(cursor, endMs));
      continue;
    }
    const end = Math.min(endMs, cursor + slotMs);
    push(n, 'ahead', cursor, end);
    cursor = end;
  }
  if (!input.ended && slotMs > 0) {
    for (let n = Math.max(lastPlanned, lastDriven) + 1; endMs - cursor >= MIN_ADDED_MS; n++) {
      const end = Math.min(endMs, cursor + slotMs);
      push(n, 'added', cursor, end);
      cursor = end;
    }
  }

  // The next turn (F1) and each member's next turn and spotting slot (F2), by the plan's positions.
  const upcoming = slots.filter((s) => s.state === 'running' || s.state === 'ahead');
  const driverOf = (n: number) => upcoming.find((s) => s.slotNo === n)?.driverId ?? undefined;
  const turns = turnsOf(
    upcoming.map((s) => ({ n: s.slotNo })),
    driverOf,
  ).filter((t) => upcoming.find((s) => s.slotNo === t.slots[0])?.state === 'ahead');
  const startOf = (n: number) => upcoming.find((s) => s.slotNo === n)!.start;
  const first = turns[0];
  const nextTurn = first
    ? { driverId: first.userId, slotNo: first.slots[0]!, start: startOf(first.slots[0]!) }
    : null;
  const members = input.members.map((m) => {
    const drive = turns.find((t) => t.userId === m.userId);
    const spot = upcoming.find((s) => s.state === 'ahead' && s.spotterId === m.userId);
    return {
      userId: m.userId,
      nextDrive: drive ? startOf(drive.slots[0]!) : null,
      nextSpot: spot?.start ?? null,
    };
  });

  return {
    basis: race ? 'race' : 'plan',
    raceStart: iso(startMs),
    raceEnd: { at: iso(endMs), source: race?.endSource ?? 'plan' },
    lapTime: {
      workingMs: working,
      source: observed !== null ? 'observed' : 'planned',
      averageMs,
    },
    projectedLaps,
    slots,
    nextTurn,
    members,
    plan: planStateOf({
      incidents: race ? (actuals?.incidents ?? []) : [],
      slots,
      settings,
      workingMs: working,
    }),
    fairShare: fairShareOf(input, {
      slots,
      working,
      projectedLaps,
      known: working !== null || lapsDone > 0,
      fromMs: Math.max(nowMs, startMs),
      endMs,
      nowMs,
    }),
  };
}

/** The live fair share (T4, F4, F5), per driver against the projected team total. */
function fairShareOf(
  input: ForecastInput,
  f: {
    slots: readonly ForecastSlot[];
    working: number | null;
    projectedLaps: number;
    known: boolean;
    fromMs: number;
    endMs: number;
    nowMs: number;
  },
): ScheduleForecast['fairShare'] {
  const lapsByDriver = input.race ? (input.actuals?.lapsByDriver ?? []) : [];
  const roster = input.members.length;
  const seen = lapsByDriver.length;
  const driverCount = Math.max(roster, seen);
  const value =
    f.known && driverCount > 0 ? Math.ceil((f.projectedLaps / driverCount) * 0.25) : null;
  // The running slot counts for whoever is in the car; the ones ahead for the plan's driver.
  const runningDriver = input.actuals?.periods.find((p) => p.running)?.driver?.userId ?? null;
  const lapsAhead = (userId: number) => {
    if (f.working === null || f.working <= 0) return 0;
    let ms = 0;
    for (const s of f.slots) {
      const mine =
        s.state === 'running'
          ? (runningDriver ?? s.driverId) === userId
          : s.state === 'ahead' && s.driverId === userId;
      if (mine) ms += Math.max(0, Date.parse(s.end) - Math.max(f.nowMs, Date.parse(s.start)));
    }
    return ms / f.working;
  };
  const row = (
    userId: number | null,
    name: string,
    lapsNow: number,
    member?: ForecastMember,
  ): ForecastDriver => {
    const projected = Math.floor(lapsNow + (userId === null ? 0 : lapsAhead(userId)));
    const optedOut = member?.fairShareOptOut ?? false;
    return {
      userId,
      name,
      lapsNow,
      projected,
      needed: value === null ? 0 : Math.max(0, value - lapsNow),
      availableH: member ? availableHours(member.availability, f.fromMs, f.endMs) : null,
      optedOut,
      warning: value !== null && projected < value && !optedOut,
    };
  };
  const drivers = input.members.map((m) =>
    row(m.userId, m.name, lapsByDriver.find((d) => d.driver.userId === m.userId)?.laps ?? 0, m),
  );
  for (const d of lapsByDriver) {
    if (d.driver.userId === null) drivers.push(row(null, d.driver.name, d.laps));
  }
  return { value, driverCount, standIn: seen <= roster, drivers };
}

/** Hours of `[fromMs, endMs)` a member has not marked unavailable, to one decimal. */
function availableHours(availability: Availability, fromMs: number, endMs: number): number {
  let ms = 0;
  for (const key of hoursTouched(fromMs, endMs)) {
    if (availability[key] === 'hard') continue;
    const h = Date.parse(key);
    ms += Math.min(h + HOUR_MS, endMs) - Math.max(h, fromMs);
  }
  return Math.round((ms / HOUR_MS) * 10) / 10;
}
