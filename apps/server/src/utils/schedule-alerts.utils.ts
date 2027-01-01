import type { AlertKind, ScheduleAlertRow } from '../dao/schedule-alerts.dao.js';

// Which alerts a schedule is due (Docs/Specs/discord-schedule-alerts.md §3, §5), as a pure function of the turn times,
// what was already sent and the clock.

/** A slot's times and who the plan has driving it. */
export interface AlertSlot {
  slotNo: number;
  state: 'done' | 'running' | 'ahead';
  driverId: number | null;
  start: number;
  end: number;
}

/** Where the times come from: the live forecast, the last good one, or the plan. */
export type AlertSource = 'live' | 'held' | 'plan';

export interface AlertInput {
  /** In slot order. */
  slots: readonly AlertSlot[];
  source: AlertSource;
  /** The schedule's alerts, oldest first. */
  rows: readonly ScheduleAlertRow[];
  leadMinOf: (userId: number) => number;
  offPlanMin: number;
  /** The working lap time. */
  lapMs: number | null;
  /** The car's laps to its next stop, from stint length and fuel; null when unknown. */
  stopInLaps: number | null;
  /** The car is on pit road. */
  inPits: boolean;
  now: number;
}

export type AlertAction =
  | {
      type: 'send';
      kind: AlertKind;
      userId: number;
      slots: number[];
      start: number;
      /** The driver handing over. */
      fromUserId: number | null;
      /** A handover counted in laps to the stop, so the message may say "box". */
      box: boolean;
      /** Alerts this one takes the place of. */
      replaces: ScheduleAlertRow[];
    }
  | { type: 'retry'; row: ScheduleAlertRow; fromUserId: number | null; start: number }
  | { type: 'edit'; row: ScheduleAlertRow; start: number }
  | { type: 'cancel'; row: ScheduleAlertRow };

export const HANDOVER_LAPS = 2;
export const MAX_ATTEMPTS = 3;
/** How long after a turn's start its alert is still worth sending: a check or two. */
const GRACE_MS = 60_000;
const EDIT_EVERY_MS = 60_000;
const MINUTE_MS = 60_000;

interface Turn {
  userId: number;
  slots: number[];
  start: number;
  fromUserId: number | null;
}

/** The turns still to start: runs of one driver over the running and ahead slots, those not yet under way. */
function upcomingTurns(slots: readonly AlertSlot[]): Turn[] {
  const turns: Turn[] = [];
  let current: Turn | null = null;
  let previous: number | null = null;
  for (const slot of slots) {
    if (slot.state === 'done') {
      previous = slot.driverId;
      continue;
    }
    // A run that began in the running slot is kept apart from `turns`: its later slots are not a turn to announce.
    const held = current as Turn | null;
    if (slot.driverId === null) current = null;
    else if (held?.userId === slot.driverId) held.slots.push(slot.slotNo);
    else {
      current = {
        userId: slot.driverId,
        slots: [slot.slotNo],
        start: slot.start,
        // A turn already under way has no handover to announce.
        fromUserId: previous === slot.driverId ? null : previous,
      };
      if (slot.state === 'ahead') turns.push(current);
    }
    previous = slot.driverId;
  }
  return turns;
}

const overlaps = (a: readonly number[], b: readonly number[]) => a.some((n) => b.includes(n));

export function dueAlerts(input: AlertInput): AlertAction[] {
  const { slots, rows, now, source } = input;
  const actions: AlertAction[] = [];
  const current = rows.filter((r) => r.replacedAt === null);
  const turns = upcomingTurns(slots);
  const running = slots.find((s) => s.state === 'running') ?? null;

  // A member who no longer drives any of an alert's slots has lost the turn.
  for (const row of current) {
    if (row.sentAt === null) continue;
    const stillTheirs = slots.some(
      (s) => row.slots.includes(s.slotNo) && s.driverId === row.userId,
    );
    if (!stillTheirs) actions.push({ type: 'cancel', row });
  }

  for (const [index, turn] of turns.entries()) {
    const mine = current.filter((r) => r.userId === turn.userId && overlaps(r.slots, turn.slots));
    const started = now > turn.start + GRACE_MS;

    const alert = mine.filter((r) => r.kind === 'turn').at(-1);
    const leadDue = now >= turn.start - input.leadMinOf(turn.userId) * MINUTE_MS;
    const send = (kind: AlertKind, box: boolean, replaces: ScheduleAlertRow[] = []) =>
      actions.push({
        type: 'send',
        kind,
        userId: turn.userId,
        slots: turn.slots,
        start: turn.start,
        fromUserId: turn.fromUserId,
        box,
        replaces,
      });
    const retry = (row: ScheduleAlertRow) => {
      // Attempts 0 with nothing sent is a post in flight, or one a restart cut short: never posted again.
      if (row.sentAt === null && row.attempts > 0 && row.attempts < MAX_ATTEMPTS && !started) {
        actions.push({ type: 'retry', row, fromUserId: turn.fromUserId, start: turn.start });
      }
    };

    if (!alert) {
      if (leadDue && !started) send('turn', false);
    } else if (alert.sentAt === null) {
      retry(alert);
    } else if (
      source !== 'held' &&
      Math.abs(turn.start - alert.announcedStart.getTime()) > input.offPlanMin * MINUTE_MS
    ) {
      if (!started) send('turn', false, mine);
      continue; // the new alert starts over: its handover is judged once it is sent
    } else if (
      Math.floor(turn.start / MINUTE_MS) !== Math.floor(alert.shownStart.getTime() / MINUTE_MS) &&
      now - alert.shownAt.getTime() >= EDIT_EVERY_MS
    ) {
      actions.push({ type: 'edit', row: alert, start: turn.start });
    }

    // Handover (N4): the next turn only, with someone to take over from, and nobody having answered.
    if (index !== 0 || turn.fromUserId === null || started) continue;
    if (mine.some((r) => r.ackedAt !== null)) continue;
    const handover = mine.find((r) => r.kind === 'handover');
    if (handover) {
      retry(handover);
      continue;
    }
    const lastSlotRunning = running !== null && running.slotNo === turn.slots[0]! - 1;

    const early = mine.find((r) => r.kind === 'early_pit');
    if (early) retry(early);
    else if (input.inPits && lastSlotRunning) send('early_pit', false);

    const byTime = input.lapMs !== null && now >= turn.start - HANDOVER_LAPS * input.lapMs;
    if (source !== 'live') {
      if (byTime) send('handover', false);
    } else if (lastSlotRunning) {
      // The fuel-based stop when it falls in this slot or just after it; else the slot's end.
      const stopAt =
        input.stopInLaps !== null && input.lapMs !== null
          ? now + input.stopInLaps * input.lapMs
          : null;
      const inReach = stopAt !== null && stopAt <= running.end + (running.end - running.start) / 2;
      if (inReach ? input.stopInLaps! <= HANDOVER_LAPS : byTime) send('handover', true);
    }
  }
  return actions;
}
