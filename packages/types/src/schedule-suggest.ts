// Ways to adjust the plan once it is off plan (Docs/Specs/schedule-replan.md §2): keep the driver in, change driver in
// the garage, or also move people to clear the conflicts. Pure, so the browser previews each and the server checks
// and writes what is applied.

import { checkPlan, type PlanInput, type PlanWarning } from './schedule-check.js';
import type { ScheduleActuals } from './schedule-actuals.js';
import type { ScheduleForecast } from './schedule-forecast.js';
import { generatePlans } from './schedule-generate.js';
import {
  checkSlotPlan,
  slotsOf,
  type ScheduleDetail,
  type SchedulePosition,
  type Slot,
} from './schedules.js';

const MINUTE_MS = 60_000;

export const SUGGESTION_KINDS = ['keep', 'change_now', 'resolve'] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

/** Each suggestion's name in the history, where the driver it named is not known. */
export const SUGGESTION_TITLES: Record<SuggestionKind, string> = {
  keep: 'Keep the driver in the car',
  change_now: 'Change driver in the garage',
  resolve: 'Fix the knock-on',
};

/** What a suggestion would do, before it is applied (A10). */
export interface SuggestionEffects {
  /** Every slot after the one under way: its new start, and how far it moved from the current plan. */
  starts: { slotNo: number; start: string; diffMin: number | null }[];
  added: number[];
  shortened: number[];
  dropped: number[];
  /** Slots ahead with nobody on the driver position. */
  noDriver: number[];
  /** Availability conflicts and rule breaks in the new plan. */
  warnings: PlanWarning[];
  /**
   * The team's projected laps and the fair share come from the overall average and the time left, so a re-plan does
   * not move them; each driver's projected laps do.
   */
  laps: {
    team: number;
    drivers: { userId: number; before: number; after: number }[];
  };
  fairShare: number | null;
}

/** A named position a suggestion changes: from whom, to whom (null: left open). */
export interface SuggestionChange {
  slotNo: number;
  role: 'driver' | 'spotter';
  from: number;
  to: number | null;
}

export interface Suggestion {
  kind: SuggestionKind;
  title: string;
  /** What happens if nobody decides (A12). */
  isDefault: boolean;
  /** The whole new plan: its slots and its positions. */
  slots: Slot[];
  positions: SchedulePosition[];
  /** The positions it gives to someone else, or leaves open, to resolve a conflict (A12). */
  changed: SuggestionChange[];
  effects: SuggestionEffects;
}

export interface SuggestInput {
  detail: Pick<
    ScheduleDetail,
    | 'startsAt'
    | 'durationMin'
    | 'stintMin'
    | 'lapTimeMs'
    | 'maxStintsInRow'
    | 'minRestMin'
    | 'minStints'
    | 'slotPlan'
    | 'positions'
    | 'pins'
    | 'lockedThrough'
    | 'members'
  >;
  actuals: ScheduleActuals;
  forecast: ScheduleForecast;
  now: string;
}

/** The ways to adjust, the default first; none while the schedule is on plan (A6c). */
export function suggestionsOf(input: SuggestInput): Suggestion[] {
  const { detail, forecast } = input;
  if (forecast.plan.state !== 'off' || detail.startsAt === null) return [];
  const anchor = Date.parse(detail.startsAt);
  const toMin = (ms: number) => Math.round((ms - anchor) / MINUTE_MS);
  const current = slotsOf(detail);
  const locked = detail.lockedThrough;
  const endMs = Date.parse(forecast.raceEnd.at);
  const nowMs = Date.parse(input.now);
  const holder = (positions: readonly SchedulePosition[], n: number, role: 'driver' | 'spotter') =>
    positions.find((p) => p.slotNo === n && p.role === role)?.userId;
  const nameOf = (userId: number | null | undefined) =>
    detail.members.find((m) => m.userId === userId)?.name;
  const running = forecast.slots.find((s) => s.state === 'running');

  /** The driven slots as planned, the one under way ending at `runningEndMs`, then `ahead` from there. */
  const planWith = (runningEndMs: number | null, ahead: { startMs: number; endMs: number }[]) => {
    const slots: Slot[] = current
      .slice(0, Math.max(0, locked - (running ? 1 : 0)))
      .map((s) => ({ ...s }));
    if (running && locked > 0 && current[locked - 1] && runningEndMs !== null) {
      slots.push({
        n: locked,
        startMin: current[locked - 1]!.startMin,
        endMin: toMin(runningEndMs),
      });
    }
    for (const a of ahead) {
      const startMin = toMin(a.startMs);
      const endMin = toMin(a.endMs);
      if (endMin <= startMin) continue;
      slots.push({ n: slots.length + 1, startMin, endMin });
    }
    return slots;
  };
  const keepPositions = (slots: readonly Slot[]) =>
    detail.positions.filter((p) => p.slotNo <= slots.length);

  const suggestions: Suggestion[] = [];

  // A: the forecast becomes the plan (the default, A12).
  const keepSlots = planWith(
    running ? Date.parse(running.end) : null,
    forecast.slots
      .filter((s) => s.state === 'ahead' || s.state === 'added')
      .map((s) => ({ startMs: Date.parse(s.start), endMs: Date.parse(s.end) })),
  );
  const keep = make('keep', keepTitle(), true, keepSlots, keepPositions(keepSlots), []);
  if (keep) suggestions.push(keep);

  // B: change driver in the garage while the car is in the pits (A11). When the current driver's turn ends with this
  // slot anyway, the repair is the handover; otherwise the next turn's driver takes the next slot now.
  const openStop = input.actuals.stops.find((s) => s.exitedAt === null);
  const runningDriver = holder(detail.positions, locked, 'driver');
  const nextDriver = holder(detail.positions, locked + 1, 'driver');
  const takeOver = current
    .filter((s) => s.n > locked)
    .map((s) => holder(detail.positions, s.n, 'driver'))
    .find((d) => d !== undefined && d !== runningDriver);
  let change: Suggestion | null = null;
  if (running && openStop && takeOver !== undefined && current.length > locked) {
    const exitMs = Math.max(nowMs, nowMs + (openStop.repair?.leftS ?? 0) * 1000);
    const slotMs = forecastSlotMs(detail, forecast);
    const count = current.length - locked;
    const ahead: { startMs: number; endMs: number }[] = [];
    let cursor = exitMs;
    for (let i = 0; i < count && cursor < endMs; i++) {
      ahead.push({ startMs: cursor, endMs: Math.min(endMs, cursor + slotMs) });
      cursor = Math.min(endMs, cursor + slotMs);
    }
    while (slotMs > 0 && endMs - cursor >= MINUTE_MS) {
      ahead.push({ startMs: cursor, endMs: Math.min(endMs, cursor + slotMs) });
      cursor = Math.min(endMs, cursor + slotMs);
    }
    const slots = planWith(exitMs, ahead);
    const dueToEnd = nextDriver !== runningDriver;
    let positions = keepPositions(slots);
    const changed: SuggestionChange[] = [];
    if (!dueToEnd && runningDriver !== undefined && slots.length > locked) {
      // The turn would have gone on: the next turn's driver takes the next slot now.
      positions = positions.map((p) =>
        p.slotNo === locked + 1 && p.role === 'driver' ? { ...p, userId: takeOver } : p,
      );
      changed.push({ slotNo: locked + 1, role: 'driver', from: runningDriver, to: takeOver });
    }
    change = make(
      'change_now',
      dueToEnd ? 'Use the repair for the driver change' : 'Change driver in the garage',
      false,
      slots,
      positions,
      changed,
    );
    if (change) suggestions.push(change);
  }

  // C: from B (or A), give the positions in conflict ahead to someone else (A12), availability first (A4).
  const base = change ?? keep;
  if (base) {
    const resolved = resolveConflicts(base);
    if (resolved) {
      const title = change
        ? 'Change driver and fix the knock-on'
        : `${keepTitle()} and fix the knock-on`;
      const fix = make('resolve', title, false, base.slots, resolved.positions, resolved.changed);
      if (fix && fix.effects.warnings.length < base.effects.warnings.length) suggestions.push(fix);
    }
  }
  return suggestions;

  function keepTitle(): string {
    const name =
      nameOf(running?.driverId) ??
      (typeof input.actuals.currentDriver === 'object' ? input.actuals.currentDriver?.name : null);
    return name ? `Keep ${name} in the car` : 'Keep the driver in the car';
  }

  function planInputOf(slots: readonly Slot[], positions: readonly SchedulePosition[]): PlanInput {
    return { settings: { ...detail, slotPlan: slots }, members: detail.members, positions };
  }

  function resolveConflicts(
    from: Suggestion,
  ): { positions: SchedulePosition[]; changed: SuggestionChange[] } | null {
    const fixable = (slotNo: number) => slotNo > locked && !detail.pins.includes(slotNo);
    const cleared = new Set<string>();
    for (const w of from.effects.warnings) {
      for (const slotNo of w.slots) {
        if (!fixable(slotNo)) continue;
        for (const role of ['driver', 'spotter'] as const) {
          if (holder(from.positions, slotNo, role) === w.userId) cleared.add(`${slotNo}:${role}`);
        }
      }
    }
    if (cleared.size === 0) return null;
    const kept = from.positions.filter((p) => !cleared.has(`${p.slotNo}:${p.role}`));
    // Fill holds every slot that is not being fixed, so only the cleared positions are given out.
    const hold = from.slots
      .map((s) => s.n)
      .filter((n) => !fixable(n) || ![...cleared].some((k) => k.startsWith(`${n}:`)));
    const result = generatePlans(planInputOf(from.slots, kept), 'fill', { pinned: hold });
    if (!result.ok) return null;
    const best = result.candidates.find((c) => c.kind === 'warnings')!;
    const filled = best.positions.filter((p) => cleared.has(`${p.slotNo}:${p.role}`));
    const positions = [...kept, ...filled].sort(
      (a, b) => a.slotNo - b.slotNo || a.role.localeCompare(b.role),
    );
    const changed = [...cleared].map((key): SuggestionChange => {
      const [slot, role] = key.split(':') as [string, 'driver' | 'spotter'];
      const slotNo = Number(slot);
      return {
        slotNo,
        role,
        from: holder(from.positions, slotNo, role)!,
        to: holder(filled, slotNo, role) ?? null,
      };
    });
    return { positions, changed };
  }

  function make(
    kind: SuggestionKind,
    title: string,
    isDefault: boolean,
    slots: Slot[],
    positions: SchedulePosition[],
    changed: SuggestionChange[],
  ): Suggestion | null {
    if (checkSlotPlan(slots, current, locked) !== null) return null;
    const check = checkPlan(planInputOf(slots, positions));
    const iso = (min: number) => new Date(anchor + min * MINUTE_MS).toISOString();
    const effects: SuggestionEffects = {
      starts: slots
        .filter((s) => s.n > locked)
        .map((s) => {
          const was = current[s.n - 1];
          return {
            slotNo: s.n,
            start: iso(s.startMin),
            diffMin: was ? s.startMin - was.startMin : null,
          };
        }),
      added: slots.filter((s) => s.n > current.length).map((s) => s.n),
      shortened: slots
        .filter((s) => {
          const was = current[s.n - 1];
          return s.n >= locked && was && s.endMin - s.startMin < was.endMin - was.startMin;
        })
        .map((s) => s.n),
      dropped: current.filter((s) => s.n > slots.length).map((s) => s.n),
      noDriver: slots
        .filter((s) => s.n > locked && holder(positions, s.n, 'driver') === undefined)
        .map((s) => s.n),
      warnings: check.warnings,
      laps: { team: forecast.projectedLaps, drivers: driverLaps(slots, positions) },
      fairShare: forecast.fairShare.value,
    };
    return { kind, title, isDefault, slots, positions, changed, effects };
  }

  /** Each member's projected laps before (the forecast's) and after: laps now plus their slots ahead. */
  function driverLaps(slots: readonly Slot[], positions: readonly SchedulePosition[]) {
    const working = forecast.lapTime.workingMs;
    const inCar = input.actuals.periods.find((p) => p.running)?.driver?.userId ?? null;
    return detail.members.map((m) => {
      const row = forecast.fairShare.drivers.find((d) => d.userId === m.userId);
      const lapsNow = row?.lapsNow ?? 0;
      let ms = 0;
      for (const s of slots) {
        if (s.n < locked) continue;
        const driver =
          s.n === locked && running
            ? (inCar ?? holder(positions, s.n, 'driver'))
            : holder(positions, s.n, 'driver');
        if (driver !== m.userId) continue;
        const from = Math.max(nowMs, anchor + s.startMin * MINUTE_MS);
        ms += Math.max(0, anchor + s.endMin * MINUTE_MS - from);
      }
      const after = working && working > 0 ? Math.floor(lapsNow + ms / working) : lapsNow;
      return { userId: m.userId, before: row?.projected ?? lapsNow, after };
    });
  }
}

/** A slot's forecast length: its planned laps at the working lap time, else the stint length (F6). */
function forecastSlotMs(
  detail: Pick<ScheduleDetail, 'stintMin' | 'lapTimeMs'>,
  forecast: ScheduleForecast,
): number {
  const stintMs = (detail.stintMin ?? 0) * MINUTE_MS;
  const working = forecast.lapTime.workingMs;
  if (detail.lapTimeMs === null || detail.lapTimeMs <= 0 || working === null) return stintMs;
  return (stintMs / detail.lapTimeMs) * working;
}
