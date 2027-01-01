import { sameStop, type ActualIncident, type ActualStop } from '@iracing-engineer/types';

// What to ask, change and report about a race's repair stops (Docs/Specs/discord-repair-alerts.md §1, §2), as a pure
// function of the recorded stops and what has been posted.

/** One stop asked about (`schedules.repair_asks`). */
export interface RepairAsk {
  enteredAt: string;
  channelId: string;
  /** Null while posting, or after a post that failed `attempts` times. */
  messageId: string | null;
  attempts: number;
  /** The answer the message shows (`answerOf`). */
  shown: string;
  /** The finish is posted, or nothing more is to be said of it. */
  finished: boolean;
  finishAttempts: number;
  /** Never asked, as someone had already said it is a repair: only its finish is to be posted (N14). */
  quiet?: boolean;
}

export type RepairAction =
  | { type: 'ask'; stop: ActualStop }
  | { type: 'watch'; stop: ActualStop }
  | { type: 'retry'; ask: RepairAsk; stop: ActualStop }
  | { type: 'edit'; ask: RepairAsk; stop: ActualStop }
  | { type: 'finish'; ask: RepairAsk; stop: ActualStop };

export interface RepairInput {
  stops: readonly ActualStop[];
  incidents: readonly ActualIncident[];
  offPlan: boolean;
  offPlanMin: number;
  asks: readonly RepairAsk[];
  now: number;
}

export const REPAIR_ATTEMPTS = 3;
/** How long after a stop ends it is still worth a first question, or a finish. */
const RECENT_MS = 15 * 60_000;

/** What a stop's answer is now: none until someone has set it by hand. */
export function answerOf(stop: ActualStop): string {
  if (!stop.manual) return '';
  return `${stop.repair ? 'yes' : 'no'}|${stop.manual.by}|${stop.manual.at}`;
}

export function repairActions(input: RepairInput): RepairAction[] {
  const { stops, asks, now } = input;
  const actions: RepairAction[] = [];
  const recent = (stop: ActualStop) =>
    stop.exitedAt === null || now - Date.parse(stop.exitedAt) <= RECENT_MS;
  /** A repair the team should hear about, answered or not. */
  const notable = (stop: ActualStop) =>
    input.offPlan && stop.repair !== null && recent(stop) && costly(input, stop);
  const stillAsking = (stop: ActualStop) => notable(stop) && !stop.manual;

  for (const stop of stops) {
    const ask = asks.find((a) => sameStop(a.enteredAt, stop.enteredAt));
    if (!ask) {
      if (stillAsking(stop)) actions.push({ type: 'ask', stop });
      else if (notable(stop)) actions.push({ type: 'watch', stop });
    } else if (ask.messageId === null && !ask.quiet) {
      // Attempts 0 with no message is a post in flight, or one a restart cut short: never posted again.
      if (ask.attempts > 0 && ask.attempts < REPAIR_ATTEMPTS && stillAsking(stop)) {
        actions.push({ type: 'retry', ask, stop });
      }
    } else {
      if (!ask.quiet && answerOf(stop) !== ask.shown) actions.push({ type: 'edit', ask, stop });
      if (
        !ask.finished &&
        ask.finishAttempts < REPAIR_ATTEMPTS &&
        stop.exitedAt !== null &&
        stop.repair !== null &&
        recent(stop)
      ) {
        actions.push({ type: 'finish', ask, stop });
      }
    }
  }
  return actions;
}

/** Whether the incident the stop belongs to has cost more than the off-plan threshold (A6c). */
function costly(input: RepairInput, stop: ActualStop): boolean {
  const entered = Date.parse(stop.enteredAt);
  return input.incidents.some(
    (i) =>
      Date.parse(i.startedAt) <= entered + 60_000 &&
      (i.endedAt === null || entered <= Date.parse(i.endedAt)) &&
      i.costS > input.offPlanMin * 60,
  );
}
