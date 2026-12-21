// On plan or off plan (Docs/Specs/schedule-off-plan.md §2): a pure rule over the incidents and the forecast, so the
// server's watcher and re-planning's preview (5c) agree.

import type { ActualIncident } from './schedule-actuals.js';
import type { ForecastSlot } from './schedule-forecast.js';
import { slotsOf, type ScheduleSettings, type SlotSource } from './schedules.js';

const MINUTE_MS = 60_000;

export interface SchedulePlanState {
  state: 'on' | 'off';
  /** When the stored state went off plan; filled in by the server. */
  since: string | null;
  /** The forecast against the plan, in minutes: the next slot's start, else the running last slot's end. */
  driftMin: number | null;
  thresholdMin: number;
  /** The incident still running, and its cost as a fraction of the threshold (1 is at it). */
  running: { costS: number; ofThreshold: number } | null;
  /** The plan's end-of-race slack: its last slot, when shorter than a stint. */
  slackMin: number;
  incidents: { startedAt: string; costS: number; slackUsedMin: number; lapsLost: number }[];
}

export interface PlanStateInput {
  incidents: readonly ActualIncident[];
  slots: readonly ForecastSlot[];
  settings: Pick<ScheduleSettings, 'startsAt' | 'durationMin' | 'stintMin' | 'offPlanMin'> &
    Pick<SlotSource, 'slotPlan'>;
  /** The working lap time, for the laps an incident lost; null without one. */
  workingMs: number | null;
}

export function planStateOf(input: PlanStateInput): SchedulePlanState {
  const { settings } = input;
  const thresholdMin = settings.offPlanMin;
  const planned = slotsOf(settings);

  // Drift (A6): early or late, against the plan.
  let driftMin: number | null = null;
  const ahead = input.slots.find((s) => s.state === 'ahead');
  const runningSlot = input.slots.find((s) => s.state === 'running');
  if (ahead) {
    driftMin = ahead.diffMin;
  } else if (runningSlot && settings.startsAt !== null) {
    const slot = planned.find((p) => p.n === runningSlot.slotNo);
    if (slot) {
      const plannedEnd = Date.parse(settings.startsAt) + slot.endMin * MINUTE_MS;
      driftMin = Math.round((Date.parse(runningSlot.end) - plannedEnd) / MINUTE_MS);
    }
  }

  // Slack (A9): the plan's short last slot is used up before an incident costs laps.
  const last = planned.at(-1);
  const lastLength = last ? last.endMin - last.startMin : 0;
  const slackMin =
    last && settings.stintMin !== null && lastLength < settings.stintMin ? lastLength : 0;
  let slackLeft = slackMin;
  const incidents = input.incidents.map((i) => {
    const costMin = i.costS / 60;
    const slackUsedMin = Math.min(slackLeft, costMin);
    slackLeft -= slackUsedMin;
    const lostMs = (costMin - slackUsedMin) * MINUTE_MS;
    return {
      startedAt: i.startedAt,
      costS: i.costS,
      slackUsedMin: Math.round(slackUsedMin * 10) / 10,
      lapsLost:
        input.workingMs !== null && input.workingMs > 0 ? Math.round(lostMs / input.workingMs) : 0,
    };
  });

  const open = input.incidents.find((i) => i.endedAt === null);
  const running = open
    ? {
        costS: open.costS,
        ofThreshold: thresholdMin > 0 ? open.costS / (thresholdMin * 60) : 0,
      }
    : null;
  // Off once a running incident's cost passes the threshold, or the forecast drifts past it (A6, A6d); back on only
  // when neither holds (A6e).
  const off =
    (running !== null && running.costS > thresholdMin * 60) ||
    (driftMin !== null && Math.abs(driftMin) > thresholdMin);

  return {
    state: off ? 'off' : 'on',
    since: null,
    driftMin,
    thresholdMin,
    running,
    slackMin,
    incidents,
  };
}
