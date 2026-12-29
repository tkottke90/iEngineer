import {
  slotsOf,
  turnsOf,
  type ActualIncident,
  type ForecastSlot,
  type ScheduleActuals,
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
  kind: 'slot';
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
  /**
   * An incident cut this piece's start or end rather than the slot's own start or end: that edge is flush against the
   * repair block, where a real slot edge is a pit stop (Docs/Specs/schedule-incident-panel.md §8).
   */
  cutStart?: boolean;
  cutEnd?: boolean;
}

export interface Bars {
  startMs: number;
  endMs: number;
  /** A tick every 2 hours from the race start, the start included. */
  ticks: number[];
  plan: Block[];
  /** The forecast row as one sequence, left to right, nothing overlapping: slot pieces and repair blocks. */
  forecast: ForecastBar[];
  nowMs: number;
}

const HOUR_MS = 60 * MINUTE_MS;
/** The axis's tick spacing. */
const TICK_MS = 2 * HOUR_MS;

/** An incident on the forecast row: from its start until the car is back on track. */
export interface RepairBar {
  kind: 'repair';
  from: number;
  to: number;
  /** What it held: `Tow and repair`, `Tow`, `Repair`, else `Incident`. */
  what: string;
  /** Where `to` comes from: its end; while it runs, when the car is expected back, else now. */
  until: 'ended' | 'expected' | 'now';
}

/** What the forecast row is made of. */
export type ForecastBar = Block | RepairBar;

/**
 * Less than this of a slot left beside an incident is not a stint: it is the gap between two ways of reckoning when the
 * car is back (the incident's from the server's clock, a previewed way's from the browser's), so it is not drawn.
 */
const MIN_PIECE_MS = MINUTE_MS;

/**
 * The slots with each incident taken out of them (Docs/Specs/schedule-incident-panel.md §8): a slot an incident falls
 * in becomes the pieces around it, and the incidents join them in time order. The forecast has already pushed the later
 * slots by the time lost, so only what is drawn changes.
 */
function carve(slots: readonly Block[], repairs: readonly RepairBar[]): ForecastBar[] {
  const pieces = slots.flatMap((slot): Block[] => {
    const cuts = repairs.filter((r) => r.from < slot.to && r.to > slot.from);
    if (cuts.length === 0) return [slot];
    const out: Block[] = [];
    let from = slot.from;
    let cutStart = false;
    for (const cut of cuts) {
      if (cut.from - from >= MIN_PIECE_MS) {
        out.push({ ...slot, from, to: cut.from, cutStart, cutEnd: true });
      }
      from = Math.max(from, cut.to);
      cutStart = true;
    }
    if (slot.to - from >= MIN_PIECE_MS) out.push({ ...slot, from, to: slot.to, cutStart });
    return out;
  });
  return [...pieces, ...repairs].sort((a, b) => a.from - b.from);
}

/**
 * The plan and the forecast on one time axis (A8, Docs/Specs/schedule-live-view.md §2.3): the plan's own slots from its
 * start time (the race's start without one), the forecast's slots without the dropped ones, cut around the incidents
 * (which are blocks of the forecast row), and the hard-availability conflicts `checkPlan` found. The axis covers both
 * rows.
 */
export function barsOf({
  d,
  positions,
  forecast,
  incidents,
  warnings,
  preview,
  nowMs,
}: {
  d: Pick<ScheduleDetail, 'startsAt' | 'durationMin' | 'stintMin' | 'slotPlan'>;
  positions: readonly SchedulePosition[];
  forecast: Pick<ScheduleForecast, 'raceStart' | 'raceEnd' | 'slots'>;
  incidents: readonly Pick<
    ActualIncident,
    'startedAt' | 'endedAt' | 'expectedBackAt' | 'tow' | 'repair'
  >[];
  warnings: readonly PlanWarning[];
  /**
   * A previewed way to adjust (Docs/Specs/schedule-incident-panel.md §10): its slots are the forecast row, with its own
   * positions' conflicts. The plan row stays the real plan.
   */
  preview?: {
    slots: readonly ForecastSlot[];
    positions: readonly SchedulePosition[];
    warnings: readonly PlanWarning[];
  };
  nowMs: number;
}): Bars {
  const driverOf = (n: number) =>
    positions.find((p) => p.slotNo === n && p.role === 'driver')?.userId ?? null;
  /** The slots whose holder marked their hours as can't, by a set of positions and its warnings. */
  const conflictsOf = (held: readonly SchedulePosition[], found: readonly PlanWarning[]) =>
    new Set(
      found
        .filter((w) => w.rule === 'availability')
        .flatMap((w) =>
          w.slots.filter((n) => held.some((p) => p.slotNo === n && p.userId === w.userId)),
        ),
    );
  const conflicted = conflictsOf(positions, warnings);
  const forecastConflicted = preview
    ? conflictsOf(preview.positions, preview.warnings)
    : conflicted;
  const anchor = Date.parse(d.startsAt ?? forecast.raceStart);
  const plan: Block[] = slotsOf(d).map((s) => {
    const driverId = driverOf(s.n);
    return {
      kind: 'slot',
      slotNo: s.n,
      from: anchor + s.startMin * MINUTE_MS,
      to: anchor + s.endMin * MINUTE_MS,
      driverId,
      open: driverId === null,
      conflict: conflicted.has(s.n),
      state: 'planned',
    };
  });
  const ahead: Block[] = (preview?.slots ?? forecast.slots)
    .filter((s) => s.state !== 'dropped')
    .map(
      (s): Block => ({
        kind: 'slot',
        slotNo: s.slotNo,
        from: Date.parse(s.start),
        to: Date.parse(s.end),
        driverId: s.driverId,
        open: s.driverId === null,
        conflict: s.state !== 'added' && forecastConflicted.has(s.slotNo),
        state: s.state,
      }),
    );

  const raceStart = Date.parse(forecast.raceStart);
  const startMs = Math.min(raceStart, ...plan.map((b) => b.from));
  const endMs = Math.max(Date.parse(forecast.raceEnd.at), ...plan.map((b) => b.to));
  const ticks: number[] = [];
  for (let t = raceStart; t <= endMs; t += TICK_MS) ticks.push(t);
  const repairs = incidents
    .map((i): RepairBar => {
      const expected = i.expectedBackAt === null ? null : Date.parse(i.expectedBackAt);
      const until =
        i.endedAt !== null ? 'ended' : expected !== null && expected > nowMs ? 'expected' : 'now';
      const to =
        until === 'ended' ? Date.parse(i.endedAt!) : until === 'expected' ? expected! : nowMs;
      const what =
        i.tow && i.repair ? 'Tow and repair' : i.tow ? 'Tow' : i.repair ? 'Repair' : 'Incident';
      return {
        kind: 'repair',
        from: Math.max(startMs, Date.parse(i.startedAt)),
        to: Math.min(endMs, to),
        what,
        until,
      };
    })
    .filter((i) => i.to > i.from);
  return { startMs, endMs, ticks, plan, forecast: carve(ahead, repairs), nowMs };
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

const laps = (n: number) => `${n} ${n === 1 ? 'lap' : 'laps'}`;

/** A count as an ordinal: `1st`, `2nd`, `11th`, `23rd`. */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/**
 * Whether a driver change is due after the slot an incident started in (Docs/Specs/schedule-incident-panel.md §2): the
 * next slot the race still has goes to someone else. `nth` is the slot's place in its driver's run of slots.
 */
export function driverChangeOf(
  startedAt: string,
  slots: readonly ForecastSlot[],
  d: Pick<ScheduleDetail, 'members'>,
): { name: string; nth: number } | null {
  const live = slots.filter((s) => s.state !== 'dropped');
  const at = Date.parse(startedAt);
  const i = live.findIndex((s) => Date.parse(s.start) <= at && at < Date.parse(s.end));
  const slot = live[i];
  const next = live[i + 1];
  if (!slot || slot.driverId === null || !next || next.driverId === slot.driverId) return null;
  const turn = turnsOf(
    live.map((s) => ({ n: s.slotNo })),
    (n) => live.find((s) => s.slotNo === n)?.driverId ?? undefined,
  ).find((t) => t.slots.includes(slot.slotNo));
  return {
    name: nameOf(d, slot.driverId) ?? 'Someone',
    nth: turn ? turn.slots.indexOf(slot.slotNo) + 1 : 1,
  };
}

/** One phase of an incident, as a tile: detected, tow, repair, back on track. */
export interface IncidentTile {
  label: string;
  value: string;
  caption: string;
  tone: 'muted' | 'good';
  /** The phase under way while the incident runs. */
  active: boolean;
}

/** A fact under the tiles: a bold lead and what follows it. */
export interface IncidentFact {
  lead: string;
  rest: string;
  tone: 'plain' | 'warn' | 'alert';
}

/** What the incident card says (A7, Docs/Specs/schedule-incident-panel.md §1). */
export interface IncidentView {
  /** Who and where: "Ben · stint 4, 12 min in"; null when neither is known. */
  title: string | null;
  tiles: IncidentTile[];
  facts: IncidentFact[];
}

export function incidentView(
  inc: ActualIncident,
  actuals: Pick<ScheduleActuals, 'periods'>,
  forecast: Pick<ScheduleForecast, 'plan' | 'lapTime' | 'slots'>,
  d: Pick<ScheduleDetail, 'members'>,
): IncidentView {
  const { plan } = forecast;
  const driver = inc.stint
    ? actuals.periods.find((p) => p.stintNos.includes(inc.stint!.no))?.driver?.name
    : undefined;
  const where = inc.stint
    ? `stint ${inc.stint.no}, ${Math.round(inc.stint.minutesIn)} min in`
    : undefined;
  const running = inc.endedAt === null;

  const lap = inc.stint?.lap ? ` Lap ${inc.stint.lap} of the stint.` : '';
  const phases: IncidentTile[] = [
    {
      label: 'Incident detected',
      value: clock(inc.startedAt),
      caption: `${TRIGGERS[inc.trigger]}.${lap}`,
      tone: 'muted',
      active: false,
    },
  ];
  if (inc.tow) {
    phases.push({
      label: 'Tow',
      value: durationText(inc.tow.durationS),
      caption: inc.tow.confirmed ? 'Confirmed from game data' : 'Probable',
      tone: inc.tow.confirmed ? 'good' : 'muted',
      active: false,
    });
  }
  if (inc.repair) {
    const left = inc.repair.leftS !== null && inc.repair.leftS > 0 ? inc.repair.leftS : null;
    phases.push({
      label: 'Repair',
      value: durationText(inc.repair.durationS),
      caption:
        left === null
          ? "From the game's repair time"
          : inc.repair.estimated
            ? `${durationText(left)} left, estimated from the game's last repair time`
            : `${durationText(left)} left, from the game's repair time`,
      tone: 'muted',
      active: false,
    });
  }
  if (running) phases.at(-1)!.active = true;
  const back = inc.endedAt ?? inc.expectedBackAt;
  const offTrackMin =
    back === null ? null : Math.round((Date.parse(back) - Date.parse(inc.startedAt)) / MINUTE_MS);
  const tiles: IncidentTile[] = [
    ...phases,
    {
      label: 'Back on track',
      value: inc.endedAt
        ? clock(inc.endedAt)
        : inc.expectedBackAt
          ? `~${clock(inc.expectedBackAt)}`
          : '—',
      caption: offTrackMin === null ? 'Not known yet' : `${offTrackMin} min off track in total`,
      tone: 'muted',
      active: false,
    },
  ];

  const facts: IncidentFact[] = [];
  const workingMs = forecast.lapTime.workingMs;
  const lapsOfRunning =
    workingMs !== null && workingMs > 0 ? Math.round((inc.costS * 1000) / workingMs) : 0;
  if (lapsOfRunning > 0) {
    facts.push({ lead: `~${laps(lapsOfRunning)}`, rest: 'of running lost', tone: 'plain' });
  }
  const ratio =
    running && plan.running
      ? plan.running.ofThreshold
      : plan.thresholdMin > 0
        ? inc.costS / (plan.thresholdMin * 60)
        : 0;
  const offSince =
    plan.state === 'off' && plan.since
      ? `. Off plan since ${clock(plan.since)}, when the forecast passed it.`
      : '';
  facts.push({
    lead: `${running ? 'Cost so far' : 'Cost'} ${Math.round(inc.costS / 60)} min`,
    rest: `of a ${plan.thresholdMin} min threshold${offSince}`,
    tone: ratio >= 1 ? 'alert' : 'warn',
  });
  const entry = plan.incidents.find((i) => i.startedAt === inc.startedAt);
  if (entry && entry.slackUsedMin > 0) {
    facts.push({
      lead: `${entry.slackUsedMin} min`,
      rest: `of end-of-race slack used up first, so the cost is about ${laps(entry.lapsLost)}`,
      tone: 'plain',
    });
  }
  const change = driverChangeOf(inc.startedAt, forecast.slots, d);
  if (change) {
    facts.push({
      lead: 'Driver change due',
      rest:
        change.nth >= 2
          ? `after this slot (${change.name}'s ${ordinal(change.nth)} in a row)`
          : 'after this slot',
      tone: 'plain',
    });
  }

  return { title: [driver, where].filter(Boolean).join(' · ') || null, tiles, facts };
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
  const forecastSlot = new Map(forecast.slots.map((f) => [f.slotNo, f]));
  const rows: ForecastSlot[] = s.slots.map((slot) => {
    const planned = current.find((c) => c.n === slot.n);
    return {
      slotNo: slot.n,
      state:
        slot.n <= d.lockedThrough
          ? (forecastSlot.get(slot.n)?.state ?? 'done')
          : s.effects.added.includes(slot.n)
            ? 'added'
            : 'ahead',
      // A driven slot stays with whoever drove it.
      driverId:
        slot.n <= d.lockedThrough
          ? (forecastSlot.get(slot.n)?.driverId ?? null)
          : holder(s.positions, slot.n, 'driver'),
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
