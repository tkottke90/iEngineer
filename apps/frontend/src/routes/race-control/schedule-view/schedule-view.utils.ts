import {
  slotsOf,
  type ActualIncident,
  type ForecastSlot,
  type ScheduleActuals,
  type SchedulePlanState,
  type ForecastSlotState,
  type PlanWarning,
  type ScheduleDetail,
  type ScheduleForecast,
  type SchedulePosition,
  type Suggestion,
} from '@iracing-engineer/types';

import { durationText } from '@/routes/schedule/race-panel';
import { clock, slotRangeText } from '@/routes/schedule/schedule.utils';

// Pure helpers for Race Control's Schedule view (Docs/Specs/schedule-live-view.md §2).

const MINUTE_MS = 60_000;

/** How far the forecast runs from the plan: `Behind plan +6 min`, `Ahead of plan −2 min`; null within a minute. */
export function driftText(driftMin: number | null): string | null {
  if (driftMin === null || Math.abs(driftMin) <= 1) return null;
  return driftMin > 0 ? `Behind plan +${driftMin} min` : `Ahead of plan −${-driftMin} min`;
}

/** A difference from the plan in whole minutes: `+6 min`, `−2 min`, `on time`. */
export function diffText(diffMin: number): string {
  if (diffMin === 0) return 'on time';
  return diffMin > 0 ? `+${diffMin} min` : `−${-diffMin} min`;
}

/** A span of time as `19:55:00`; never negative. */
export function hmsText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

/** How long until a time: `in 42 min`, `in 1 h 05 min`, `now` once it is under a minute away or past. */
export function countdownText(iso: string, nowMs: number): string {
  const min = Math.round((Date.parse(iso) - nowMs) / MINUTE_MS);
  if (min < 1) return 'now';
  if (min < 60) return `in ${min} min`;
  return `in ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

/** A member's name by user id; null for nobody, `Someone` for an id not on the roster. */
export function nameOf(d: Pick<ScheduleDetail, 'members'>, userId: number | null): string | null {
  if (userId === null) return null;
  return d.members.find((m) => m.userId === userId)?.name ?? 'Someone';
}

/** When the plan has a slot end, from its start time and its own slots; null without a start time. */
export function plannedEndOf(
  d: Pick<ScheduleDetail, 'startsAt' | 'durationMin' | 'stintMin' | 'slotPlan'>,
  slotNo: number,
): string | null {
  const slot = slotsOf(d).find((s) => s.n === slotNo);
  if (!slot || d.startsAt === null) return null;
  return new Date(Date.parse(d.startsAt) + slot.endMin * MINUTE_MS).toISOString();
}

/** One slot drawn on a row of the plan-vs-forecast bars, in epoch milliseconds. */
export interface Block {
  slotNo: number;
  from: number;
  to: number;
  driverId: number | null;
  /** Nobody is set to drive it. */
  open: boolean;
  /** Someone holds a position in it during hours they marked as can't. */
  conflict: boolean;
  /** `planned` on the plan's row; the forecast's state on its own. */
  state: 'planned' | ForecastSlotState;
}

export interface Bars {
  startMs: number;
  endMs: number;
  /** A tick each race hour after the start. */
  hours: number[];
  plan: Block[];
  forecast: Block[];
  /** Each incident's span, to now while it runs, clipped to the axis. */
  incidents: { from: number; to: number }[];
  nowMs: number;
}

const HOUR_MS = 60 * MINUTE_MS;

/**
 * The plan and the forecast on one time axis (A8, Docs/Specs/schedule-live-view.md §2.3): the plan's own slots from its
 * start time (the race's start without one), the forecast's slots without the dropped ones, the incidents, and the
 * hard-availability conflicts `checkPlan` found. The axis covers both rows.
 */
export function barsOf({
  d,
  positions,
  forecast,
  incidents,
  warnings,
  nowMs,
}: {
  d: Pick<ScheduleDetail, 'startsAt' | 'durationMin' | 'stintMin' | 'slotPlan'>;
  positions: readonly SchedulePosition[];
  forecast: Pick<ScheduleForecast, 'raceStart' | 'raceEnd' | 'slots'>;
  incidents: readonly Pick<ActualIncident, 'startedAt' | 'endedAt'>[];
  warnings: readonly PlanWarning[];
  nowMs: number;
}): Bars {
  const driverOf = (n: number) =>
    positions.find((p) => p.slotNo === n && p.role === 'driver')?.userId ?? null;
  const conflicted = new Set(
    warnings
      .filter((w) => w.rule === 'availability')
      .flatMap((w) =>
        w.slots.filter((n) => positions.some((p) => p.slotNo === n && p.userId === w.userId)),
      ),
  );
  const anchor = Date.parse(d.startsAt ?? forecast.raceStart);
  const plan: Block[] = slotsOf(d).map((s) => {
    const driverId = driverOf(s.n);
    return {
      slotNo: s.n,
      from: anchor + s.startMin * MINUTE_MS,
      to: anchor + s.endMin * MINUTE_MS,
      driverId,
      open: driverId === null,
      conflict: conflicted.has(s.n),
      state: 'planned',
    };
  });
  const ahead: Block[] = forecast.slots
    .filter((s) => s.state !== 'dropped')
    .map((s) => ({
      slotNo: s.slotNo,
      from: Date.parse(s.start),
      to: Date.parse(s.end),
      driverId: s.driverId,
      open: s.driverId === null,
      conflict: s.state !== 'added' && conflicted.has(s.slotNo),
      state: s.state,
    }));

  const raceStart = Date.parse(forecast.raceStart);
  const startMs = Math.min(raceStart, ...plan.map((b) => b.from));
  const endMs = Math.max(Date.parse(forecast.raceEnd.at), ...plan.map((b) => b.to));
  const hours: number[] = [];
  for (let t = raceStart + HOUR_MS; t < endMs; t += HOUR_MS) hours.push(t);
  const spans = incidents
    .map((i) => ({
      from: Math.max(startMs, Date.parse(i.startedAt)),
      to: Math.min(endMs, i.endedAt === null ? nowMs : Date.parse(i.endedAt)),
    }))
    .filter((i) => i.to > i.from);
  return { startMs, endMs, hours, plan, forecast: ahead, incidents: spans, nowMs };
}

/**
 * The incident the view shows (Docs/Specs/schedule-adjust-view.md §2.2): the one still running, whatever its cost
 * (A6c); else, while the schedule is off plan, the latest, since it explains why.
 */
export function shownIncident(
  actuals: ScheduleActuals | null,
  forecast: Pick<ScheduleForecast, 'plan'> | null,
): ActualIncident | null {
  if (!actuals || !forecast) return null;
  const running = actuals.incidents.find((i) => i.endedAt === null);
  if (running) return running;
  if (forecast.plan.state !== 'off') return null;
  return actuals.incidents.reduce<ActualIncident | null>(
    (latest, i) => (!latest || i.startedAt > latest.startedAt ? i : latest),
    null,
  );
}

const TRIGGERS: Record<ActualIncident['trigger'], string> = {
  contact: 'Incident count rose, then slow or off the track',
  tow: 'Towed',
  repair: 'Repair stop',
};

/** What the incident card says (A7): what happened and when, the tow and repair, its cost against the threshold. */
export interface IncidentView {
  /** Who and where: "Ben · stint 4, 12 min in"; null when neither is known. The panel is titled Incident already. */
  title: string | null;
  rows: { label: string; value: string }[];
  cost: string;
  /** The cost as a share of the threshold; 1 is at it. */
  ratio: number;
  offSince: string | null;
  lapsLost: string | null;
  slack: string | null;
}

export function incidentView(
  inc: ActualIncident,
  actuals: Pick<ScheduleActuals, 'periods'>,
  plan: SchedulePlanState,
): IncidentView {
  const driver = inc.stint
    ? actuals.periods.find((p) => p.stintNos.includes(inc.stint!.no))?.driver?.name
    : undefined;
  const where = inc.stint
    ? `stint ${inc.stint.no}, ${Math.round(inc.stint.minutesIn)} min in`
    : undefined;
  const rows = [{ label: 'Detected', value: `${clock(inc.startedAt)} · ${TRIGGERS[inc.trigger]}` }];
  if (inc.tow) {
    rows.push({
      label: 'Tow',
      value: `${durationText(inc.tow.durationS)} · ${inc.tow.confirmed ? 'confirmed from game data' : 'probable'}`,
    });
  }
  if (inc.repair) {
    const left =
      inc.repair.leftS !== null && inc.repair.leftS > 0
        ? ` · ${durationText(inc.repair.leftS)} left, from the game's repair time`
        : '';
    rows.push({ label: 'Repair', value: `${durationText(inc.repair.durationS)}${left}` });
  }
  rows.push({
    label: 'Back on track',
    value: inc.endedAt
      ? clock(inc.endedAt)
      : inc.expectedBackAt
        ? `~${clock(inc.expectedBackAt)}`
        : 'not known yet',
  });
  const running = inc.endedAt === null && plan.running;
  const entry = plan.incidents.find((i) => i.startedAt === inc.startedAt);
  return {
    title: [driver, where].filter(Boolean).join(' · ') || null,
    rows,
    cost: `${Math.round(inc.costS / 60)} min of a ${plan.thresholdMin} min threshold`,
    ratio: running
      ? plan.running!.ofThreshold
      : plan.thresholdMin > 0
        ? inc.costS / (plan.thresholdMin * 60)
        : 0,
    offSince: plan.state === 'off' && plan.since ? `Off plan since ${clock(plan.since)}` : null,
    lapsLost: entry && entry.lapsLost > 0 ? `~${entry.lapsLost} laps of running lost` : null,
    slack:
      entry && entry.slackUsedMin > 0
        ? `${entry.slackUsedMin} min of end-of-race slack used up first`
        : null,
  };
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What a way to adjust does (A10, Docs/Specs/schedule-adjust-view.md §2.3): the next slot's new start, the slots it
 * adds, shortens, drops or leaves without a driver, its warnings, the positions it changes, and the team's laps and
 * fair share, which a re-plan does not move.
 */
export function suggestionRows(
  s: Suggestion,
  d: Pick<ScheduleDetail, 'members'>,
): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const next = s.effects.starts[0];
  if (next) {
    const moved = next.diffMin === null ? '' : `, ${diffText(next.diffMin)}`;
    rows.push({ label: 'Next', value: `Slot ${next.slotNo} starts ${clock(next.start)}${moved}` });
  }
  const lists = [
    ['Added', s.effects.added],
    ['Shortened', s.effects.shortened],
    ['Dropped', s.effects.dropped],
    ['No driver', s.effects.noDriver],
  ] as const;
  for (const [label, slots] of lists) {
    if (slots.length > 0) rows.push({ label, value: sentence(slotRangeText(slots)) });
  }
  const n = s.effects.warnings.length;
  rows.push({ label: 'Warnings', value: n === 0 ? 'None' : String(n) });
  for (const c of s.changed) {
    rows.push({
      label: `Slot ${c.slotNo} ${c.role}`,
      value: `${nameOf(d, c.from)} → ${c.to === null ? 'open' : nameOf(d, c.to)}`,
    });
  }
  rows.push({
    label: 'Team laps',
    value: `~${s.effects.laps.team} · fair share ${s.effects.fairShare ?? '–'} (unchanged)`,
  });
  return rows;
}

/**
 * A way to adjust as the slot list's rows (A13): its own slots and positions, each with its move from the current
 * plan; slots driven or under way keep the forecast's state, and the slots it drops follow, at their planned times.
 */
export function previewRowsOf(
  s: Suggestion,
  d: Pick<
    ScheduleDetail,
    'startsAt' | 'durationMin' | 'stintMin' | 'slotPlan' | 'positions' | 'lockedThrough'
  >,
  forecast: Pick<ScheduleForecast, 'raceStart' | 'slots'>,
): ForecastSlot[] {
  const anchor = Date.parse(d.startsAt ?? forecast.raceStart);
  const at = (min: number) => new Date(anchor + min * MINUTE_MS).toISOString();
  const current = slotsOf(d);
  const holder = (positions: readonly SchedulePosition[], n: number, role: 'driver' | 'spotter') =>
    positions.find((p) => p.slotNo === n && p.role === role)?.userId ?? null;
  const stateOf = new Map(forecast.slots.map((f) => [f.slotNo, f.state]));
  const rows: ForecastSlot[] = s.slots.map((slot) => {
    const planned = current.find((c) => c.n === slot.n);
    return {
      slotNo: slot.n,
      state:
        slot.n <= d.lockedThrough
          ? (stateOf.get(slot.n) ?? 'done')
          : s.effects.added.includes(slot.n)
            ? 'added'
            : 'ahead',
      driverId: holder(s.positions, slot.n, 'driver'),
      spotterId: holder(s.positions, slot.n, 'spotter'),
      plannedStart: planned ? at(planned.startMin) : null,
      start: at(slot.startMin),
      end: at(slot.endMin),
      diffMin: planned ? Math.round(slot.startMin - planned.startMin) : null,
    };
  });
  for (const n of s.effects.dropped) {
    const planned = current.find((c) => c.n === n);
    if (!planned) continue;
    rows.push({
      slotNo: n,
      state: 'dropped',
      driverId: holder(d.positions, n, 'driver'),
      spotterId: holder(d.positions, n, 'spotter'),
      plannedStart: at(planned.startMin),
      start: at(planned.startMin),
      end: at(planned.endMin),
      diffMin: 0,
    });
  }
  return rows;
}
