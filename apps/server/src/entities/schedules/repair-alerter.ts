import type { ActualStop } from '@iracing-engineer/types';
import type { ScheduleBundle, SchedulesDao } from '../../dao/schedules.dao.js';
import {
  answerOf,
  REPAIR_ATTEMPTS,
  repairActions,
  type RepairAction,
  type RepairAsk,
} from '../../utils/repair-alerts.utils.js';
import type { BotHandle, DiscordBots } from '../discord/bots.js';
import { repairFinished, repairQuestion } from '../discord/features/repair-alerts.js';
import { discordStatusOf } from '../discord/rest.js';
import type { ScheduleActualsService } from './actuals-service.js';

export interface RepairAlerterDeps {
  schedules: Pick<SchedulesDao, 'saveRepairAsks'>;
  bots: Pick<DiscordBots, 'posted' | 'report'>;
  actuals: Pick<ScheduleActualsService, 'actualsFor'>;
}

export interface RepairPass {
  bundle: ScheduleBundle;
  bot: BotHandle;
  now: number;
}

/** Errors a further try cannot mend. */
const FINAL_STATUSES = [401, 403, 404];

/**
 * Asks a Live schedule's channel about its repair stops (Docs/Specs/discord-repair-alerts.md). Runs in the alert
 * runner's pass, after the plan update, so going off plan is announced first.
 */
export class RepairAlerter {
  constructor(private readonly deps: RepairAlerterDeps) {}

  async run({ bundle, bot, now }: RepairPass): Promise<void> {
    const { row } = bundle;
    if (row.status !== 'live' || !row.repairAlerts) return;
    const asks = [...((row.repairAsks as unknown as RepairAsk[] | null) ?? [])];
    const offPlan = row.planState === 'off';
    // The actuals are not cheap: read only when there can be something to say.
    if (!offPlan && asks.length === 0) return;
    const { stops, incidents } = await this.deps.actuals.actualsFor(row.id, row.ownerId);
    const actions = repairActions({
      stops,
      incidents,
      offPlan,
      offPlanMin: row.offPlanMin,
      asks,
      now,
    });
    const save = () => this.deps.schedules.saveRepairAsks(row.id, asks);
    for (const action of actions) await this.#apply(bundle, bot, asks, action, save);
  }

  async #apply(
    { row }: ScheduleBundle,
    bot: BotHandle,
    asks: RepairAsk[],
    action: RepairAction,
    save: () => Promise<void>,
  ): Promise<void> {
    const { stop } = action;
    const question = () => repairQuestion(row.id, row.name, stop);
    if (action.type === 'watch') {
      asks.push({ ...newAsk(stop, row.discordChannelId!), quiet: true });
      await save();
    } else if (action.type === 'ask' || action.type === 'retry') {
      const ask = action.type === 'retry' ? action.ask : newAsk(stop, row.discordChannelId!);
      if (action.type === 'ask') asks.push(ask);
      ask.shown = answerOf(stop);
      // One first seen over gets its question in the past tense and no finish of its own.
      ask.finished = stop.exitedAt !== null;
      // Saved before posting, so a restart cannot ask twice.
      await save();
      try {
        ask.messageId = (await bot.api.createMessage(ask.channelId, question())).id;
        await this.deps.bots.posted(bot);
      } catch (err) {
        ask.attempts = attemptsAfter(err, ask.attempts);
        await this.deps.bots.report(bot, err);
      }
      await save();
    } else if (action.type === 'edit') {
      const body = question();
      try {
        await bot.api.editMessage(action.ask.channelId, action.ask.messageId!, {
          content: body.content,
          components: body.components,
          allowed_mentions: body.allowed_mentions,
        });
      } catch (err) {
        await this.deps.bots.report(bot, err);
        // Tried again at the next check, unless nothing would mend it: the channel must not keep the old answer.
        if (!FINAL_STATUSES.includes(discordStatusOf(err) ?? 0)) return;
      }
      action.ask.shown = answerOf(stop);
      await save();
    } else {
      action.ask.finished = true;
      await save();
      try {
        await bot.api.createMessage(action.ask.channelId, repairFinished(row.name, stop));
        await this.deps.bots.posted(bot);
      } catch (err) {
        action.ask.finished = false;
        action.ask.finishAttempts = attemptsAfter(err, action.ask.finishAttempts);
        await save();
        await this.deps.bots.report(bot, err);
      }
    }
  }
}

const attemptsAfter = (err: unknown, attempts: number) =>
  FINAL_STATUSES.includes(discordStatusOf(err) ?? 0) ? REPAIR_ATTEMPTS : attempts + 1;

function newAsk(stop: ActualStop, channelId: string): RepairAsk {
  return {
    enteredAt: stop.enteredAt,
    channelId,
    messageId: null,
    attempts: 0,
    shown: '',
    finished: false,
    finishAttempts: 0,
  };
}
