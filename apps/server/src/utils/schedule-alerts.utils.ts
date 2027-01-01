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
  /** In slot order, dropped ones left out. */
  slots: readonly AlertSlot[];
  /** Who the plan has driving each slot, whatever has happened on track. */
  planned: ReadonlyMap<number, number>;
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
  /**
   * The previous driver stayed in through a stop into a slot planned for this one: a drive-through, or a change of
   * mind. Nothing says which, so no time is announced; the handover still follows the car's next stop.
   */
  deferred: boolean;
}

/** The turns still to start: runs of one driver over the running and ahead slots, those not yet under way. */
function upcomingTurns(slots: readonly AlertSlot[], planned: ReadonlyMap<number, number>): Turn[] {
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
        deferred: false,
      };
      if (slot.state === 'ahead') turns.push(current);
    }
    const due = planned.get(slot.slotNo);
    if (slot.state === 'running' && previous === slot.driverId && due !== undefined) {
      if (due !== slot.driverId && slot.driverId !== null) {
        // Their later slots join this turn.
        current = {
          userId: due,
          slots: [slot.slotNo],
          start: slot.end,
          fromUserId: slot.driverId,
          deferred: true,
        };
        turns.push(current);
      }
    }
    previous = slot.driverId;
  }
  return turns;
}

/**
 * Whether the driver has run past their stint. The forecast cannot end the running slot in the past, so its end, and
 * every start after it, then slides with the clock and says nothing new.
 */
export function overrunning(
  slots: readonly AlertSlot[],
  source: AlertSource,
  now: number,
): boolean {
  const running = slots.find((s) => s.state === 'running');
  return source === 'live' && running !== undefined && running.end - now < GRACE_MS;
}

const overlaps = (a: readonly number[], b: readonly number[]) => a.some((n) => b.includes(n));

export function dueAlerts(input: AlertInput): AlertAction[] {
  const { slots, rows, now, source } = input;
  const actions: AlertAction[] = [];
  const current = rows.filter((r) => r.replacedAt === null);
  const turns = upcomingTurns(slots, input.planned);
  const running = slots.find((s) => s.state === 'running') ?? null;
  // The last slot the car has reached: a stop closes a stint before the next one opens, leaving none running.
  const reached = slots.filter((s) => s.state !== 'ahead').at(-1) ?? null;

  const sliding = overrunning(slots, source, now);

  // A member the plan no longer has on any of an alert's slots has lost the turn. Only the plan decides: stops and
  // lap pace move what the forecast says of a slot without anyone changing their mind.
  for (const row of current) {
    if (row.sentAt === null) continue;
    const stillTheirs = row.slots.some((n) => input.planned.get(n) === row.userId);
    if (!stillTheirs) actions.push({ type: 'cancel', row });
  }

  // The first turn still to start: on planned times those long past are listed too.
  const next = turns.find((t) => t.deferred || now <= t.start + GRACE_MS);

  for (const turn of turns) {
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

    if (turn.deferred) {
      // Nothing to announce or correct until it is clear when they get in.
    } else if (!alert) {
      if (leadDue && !started) send('turn', false);
    } else if (alert.sentAt === null) {
      retry(alert);
    } else if (sliding) {
      // They were told once; the handover below still stands.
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
    if (turn !== next || turn.fromUserId === null) continue;
    if (mine.some((r) => r.ackedAt !== null)) continue;
    const handover = mine.find((r) => r.kind === 'handover');
    if (handover) {
      retry(handover);
      continue;
    }
    const before = turn.deferred ? turn.slots[0]! : turn.slots[0]! - 1;
    const lastSlotRunning = running !== null && running.slotNo === before;

    const early = mine.find((r) => r.kind === 'early_pit');
    if (early) retry(early);
    else if (input.inPits && reached?.slotNo === before) send('early_pit', false);

    if (turn.deferred) {
      if (source === 'live' && input.stopInLaps !== null && input.stopInLaps <= HANDOVER_LAPS) {
        send('handover', true);
      }
      continue;
    }
    const byTime = input.lapMs !== null && now >= turn.start - HANDOVER_LAPS * input.lapMs;
    if (source !== 'live') {
      if (byTime) send('handover', false);
    } else if (lastSlotRunning) {
      // The fuel-based stop when it falls near this slot's end; an earlier one is no handover. Else the slot's end.
      const stopAt =
        input.stopInLaps !== null && input.lapMs !== null
          ? now + input.stopInLaps * input.lapMs
          : null;
      const length = running.end - running.start;
      const inReach =
        stopAt !== null && stopAt >= running.end - length / 4 && stopAt <= running.end + length / 2;
      if (inReach ? input.stopInLaps! <= HANDOVER_LAPS : byTime) send('handover', true);
    }
  }
  return actions;
}
