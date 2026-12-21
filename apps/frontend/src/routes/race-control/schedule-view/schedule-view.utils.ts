import {
  slotsOf,
  type ActualIncident,
  type ScheduleActuals,
  type SchedulePlanState,
  type ForecastSlotState,
  type PlanWarning,
  type ScheduleDetail,
  type ScheduleForecast,
  type SchedulePosition,
} from '@iracing-engineer/types';

import { durationText } from '@/routes/schedule/race-panel';
import { clock } from '@/routes/schedule/schedule.utils';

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
  title: string;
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
    title: ['Incident', driver, where].filter(Boolean).join(' · '),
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
