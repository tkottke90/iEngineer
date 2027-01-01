import type { NamespacedLogger } from '@tkottke90/logger';
import type { ScheduleAlertRow, ScheduleAlertsDao } from '../../dao/schedule-alerts.dao.js';
import type { ScheduleRow, SchedulesDao } from '../../dao/schedules.dao.js';
import type { UserDao } from '../../dao/users.dao.js';
import { dueAlerts, MAX_ATTEMPTS, type AlertAction } from '../../utils/schedule-alerts.utils.js';
import type { BotHandle, DiscordBots } from '../discord/bots.js';
import {
  acknowledgedLine,
  alertMessage,
  type AlertMessage,
} from '../discord/features/schedule-alerts.js';
import { discordStatusOf } from '../discord/rest.js';
import type { AlertTimes, ScheduleTimes } from './alert-times.js';
import type { PlanUpdater } from './plan-updater.js';
import type { RepairAlerter } from './repair-alerter.js';

export interface AlertRunnerDeps {
  schedules: Pick<SchedulesDao, 'alerting' | 'detail'>;
  alerts: Pick<
    ScheduleAlertsDao,
    'ofSchedule' | 'claim' | 'markSent' | 'markFailed' | 'markShown' | 'markReplaced'
  >;
  users: Pick<UserDao, 'discordOf'>;
  bots: Pick<DiscordBots, 'botOf' | 'posted' | 'report'>;
  times: Pick<AlertTimes, 'timesFor'>;
  planUpdates: Pick<PlanUpdater, 'update'>;
  repairs: Pick<RepairAlerter, 'run'>;
  /** Tells a schedule's open pages its alerts changed. */
  changed: (scheduleId: number) => void;
  logger: Pick<NamespacedLogger, 'warn'>;
  intervalMs?: number;
  now?: () => number;
}

/** What one pass knows of its schedule, for writing messages. */
interface Pass {
  row: ScheduleRow;
  bot: BotHandle;
  times: ScheduleTimes;
  memberOf: (userId: number) => AlertMessage['member'];
}

/** Errors a further try cannot mend: a refused token, no access, the channel gone. */
const FINAL_STATUSES = [401, 403, 404];

/** A Final schedule nobody linked, a day past its planned end: nothing will come due, and nobody ends it. */
function overAndGone(row: ScheduleRow, now: number): boolean {
  if (row.status !== 'final' || row.linkState === 'linked' || !row.startsAt) return false;
  return now > row.startsAt.getTime() + (row.durationMin ?? 0) * 60_000 + 24 * 60 * 60_000;
}

/**
 * Posts each schedule's due turn alerts (Docs/Specs/discord-schedule-alerts.md §3): every 15 s, and at once when a car
 * enters the pits. Off the live path: a failure is logged and the next check tries again.
 */
export class AlertRunner {
  readonly #now: () => number;
  /** One pass per schedule at a time; asking during one queues exactly one more. */
  readonly #busy = new Map<number, { again: boolean; done: Promise<void> }>();
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: AlertRunnerDeps) {
    this.#now = deps.now ?? Date.now;
  }

  /** The first check waits an interval, so a restarted server has heard from the cars before it judges them. */
  start(): void {
    this.#timer = setInterval(() => void this.tick(), this.deps.intervalMs ?? 15_000);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async tick(): Promise<void> {
    try {
      const rows = await this.deps.schedules.alerting();
      await Promise.all(rows.map((row) => this.run(row.id)));
    } catch (err) {
      this.deps.logger.warn('Checking schedule alerts failed', { error: String(err) });
    }
  }

  run(id: number): Promise<void> {
    const busy = this.#busy.get(id);
    if (busy) {
      busy.again = true;
      return busy.done;
    }
    const state = { again: false, done: Promise.resolve() };
    state.done = (async () => {
      do {
        state.again = false;
        await this.#pass(id).catch((err: unknown) => {
          this.deps.logger.warn('A schedule’s alerts failed', { id, error: String(err) });
        });
      } while (state.again);
    })().finally(() => this.#busy.delete(id));
    this.#busy.set(id, state);
    return state.done;
  }

  async #pass(id: number): Promise<void> {
    const bundle = await this.deps.schedules.detail(id);
    if (!bundle) return;
    const { row } = bundle;
    if ((row.status !== 'final' && row.status !== 'live') || !row.discordChannelId) return;
    const bot = await this.deps.bots.botOf(row.ownerId);
    if (!bot || bot.tokenRejected) return;

    const now = this.#now();
    if (overAndGone(row, now)) return;
    const times = await this.deps.times.timesFor(row, now);
    const [sent, accounts] = await Promise.all([
      this.deps.alerts.ofSchedule(id),
      this.deps.users.discordOf(bundle.members.map((m) => m.userId)),
    ]);
    // A post that never got through to a channel the owner has since replaced is tried afresh in the new one.
    const rows = sent.filter((a) => a.sentAt !== null || a.channelId === row.discordChannelId);
    const leads = new Map(bundle.members.map((m) => [m.userId, m.alertLeadMin]));
    const pass: Pass = {
      row,
      bot,
      times,
      memberOf: (userId) => ({
        name: bundle.names.get(userId) ?? 'A driver',
        discordId: accounts.get(userId)?.id ?? null,
      }),
    };
    // Without a start time the plan has no clock to alert by; plan updates still go out.
    const clocked = !(times.source === 'plan' && row.startsAt === null);
    const due = {
      slots: times.slots,
      planned: new Map(
        bundle.positions.filter((p) => p.role === 'driver').map((p) => [p.slotNo, p.userId]),
      ),
      source: times.source,
      rows,
      leadMinOf: (userId: number) => leads.get(userId) ?? 10,
      offPlanMin: row.offPlanMin,
      lapMs: times.lapMs,
      stopInLaps: times.stopInLaps,
      inPits: times.inPits,
      now,
    };
    const actions = clocked ? dueAlerts(due) : [];
    for (const action of actions) await this.#apply(pass, action);
    if (actions.length > 0) this.deps.changed(id);
    await this.deps.planUpdates.update({
      bundle,
      bot,
      times,
      // Read again after posting, so a move a turn alert has just announced is not repeated.
      alerts: actions.length > 0 ? await this.deps.alerts.ofSchedule(id) : rows,
      memberOf: pass.memberOf,
      now,
    });
    await this.deps.repairs.run({ bundle, bot, now });
  }

  async #apply(pass: Pass, action: AlertAction): Promise<void> {
    const { alerts } = this.deps;
    const now = new Date(this.#now());
    if (action.type === 'send') {
      for (const old of action.replaces) {
        await alerts.markReplaced(old.id, now);
        await this.#strike(pass, old, 'This alert was replaced.');
      }
      const row = await alerts.claim({
        scheduleId: pass.row.id,
        userId: action.userId,
        kind: action.kind,
        slots: action.slots,
        start: new Date(action.start),
        channelId: pass.row.discordChannelId!,
      });
      await this.#post(pass, row, action);
    } else if (action.type === 'retry') {
      await alerts.markShown(action.row.id, new Date(action.start), now);
      await this.#post(pass, action.row, { ...action, box: pass.times.source === 'live' });
    } else if (action.type === 'edit') {
      await alerts.markShown(action.row.id, new Date(action.start), now);
      const message = alertMessage(this.#message(pass, action.row, action.start, null, false));
      const acked = action.row.ackedAt
        ? {
            content: `${message.content}\n${acknowledgedLine(pass.memberOf(action.row.userId).name, action.row.ackedAt)}`,
            components: [],
          }
        : {};
      await this.#edit(pass, action.row, { ...message, ...acked, allowed_mentions: { parse: [] } });
    } else {
      await alerts.markReplaced(action.row.id, now);
      await this.#strike(pass, action.row, 'This turn has changed.');
    }
  }

  #message(
    pass: Pass,
    row: ScheduleAlertRow,
    start: number,
    fromUserId: number | null,
    box: boolean,
  ): AlertMessage {
    return {
      alertId: row.id,
      kind: row.kind as AlertMessage['kind'],
      scheduleName: pass.row.name,
      member: pass.memberOf(row.userId),
      from: fromUserId === null ? null : pass.memberOf(fromUserId).name,
      start,
      box,
      staleSince: pass.times.staleSince,
    };
  }

  async #post(
    pass: Pass,
    row: ScheduleAlertRow,
    { start, fromUserId, box }: { start: number; fromUserId: number | null; box: boolean },
  ): Promise<void> {
    const body = alertMessage(this.#message(pass, row, start, fromUserId, box));
    let messageId: string;
    try {
      messageId = (await pass.bot.api.createMessage(row.channelId, body)).id;
    } catch (err) {
      const final = FINAL_STATUSES.includes(discordStatusOf(err) ?? 0);
      await this.deps.alerts.markFailed(row.id, final ? MAX_ATTEMPTS : row.attempts + 1);
      await this.deps.bots.report(pass.bot, err);
      return;
    }
    await this.deps.alerts.markSent(row.id, messageId, new Date(this.#now()));
    await this.deps.bots.posted(pass.bot);
  }

  async #edit(
    pass: Pass,
    row: ScheduleAlertRow,
    body: Parameters<BotHandle['api']['editMessage']>[2],
  ): Promise<void> {
    if (!row.messageId) return;
    await pass.bot.api
      .editMessage(row.channelId, row.messageId, body)
      .catch((err: unknown) => this.deps.bots.report(pass.bot, err));
  }

  /** Takes a message's button away and says why. */
  #strike(pass: Pass, row: ScheduleAlertRow, why: string): Promise<void> {
    return this.#edit(pass, row, { content: why, components: [], allowed_mentions: { parse: [] } });
  }
}
