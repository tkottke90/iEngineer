import { isDeepStrictEqual } from 'node:util';
import { checkPlan } from '@iracing-engineer/types';
import type { ScheduleAlertRow } from '../../dao/schedule-alerts.dao.js';
import type { ScheduleBundle, SchedulesDao } from '../../dao/schedules.dao.js';
import { planInputOf } from '../../dto/schedules.dto.js';
import { planUpdate, type Announced, type Shortfall } from '../../utils/plan-updates.utils.js';
import type { BotHandle, DiscordBots } from '../discord/bots.js';
import { planUpdateMessage, type PlanMember } from '../discord/features/plan-update.js';
import type { ScheduleTimes } from './alert-times.js';

/** How long after a failed post the next try waits. */
const RETRY_MS = 10 * 60_000;

export interface PlanUpdaterDeps {
  schedules: Pick<SchedulesDao, 'saveAnnounced'>;
  bots: Pick<DiscordBots, 'posted' | 'report'>;
}

export interface PlanUpdatePass {
  bundle: ScheduleBundle;
  bot: BotHandle;
  times: ScheduleTimes;
  alerts: readonly ScheduleAlertRow[];
  memberOf: (userId: number) => PlanMember;
  now: number;
}

/**
 * Posts a schedule's "Plan update" when it has news (Docs/Specs/discord-plan-alerts.md §1). Runs in the alert runner's
 * pass, after the turn alerts, so it knows what they have said.
 */
export class PlanUpdater {
  constructor(private readonly deps: PlanUpdaterDeps) {}

  async update({ bundle, bot, times, alerts, memberOf, now }: PlanUpdatePass): Promise<void> {
    const { row } = bundle;
    const { forecast } = times;
    const leads = new Map(bundle.members.map((m) => [m.userId, m.alertLeadMin]));
    const raceStarted = forecast.basis === 'race';
    // Without a start time the plan has no clock: a slot has no time to report.
    const clocked = !(times.source === 'plan' && row.startsAt === null);
    const result = planUpdate({
      snapshot: row.announced as Announced | null,
      positions: bundle.positions,
      slots: clocked ? times.slots : [],
      source: times.source,
      raceStarted,
      off:
        row.status !== 'live' || times.staleSince
          ? null
          : {
              state: row.planState as 'on' | 'off',
              driftMin: forecast.plan.driftMin,
              stoppedSince: times.heldSince?.getTime() ?? null,
            },
      planShort: raceStarted ? [] : planShortfalls(bundle),
      raceShort: raceStarted ? raceShortfalls(times) : [],
      offPlanMin: row.offPlanMin,
      // A person's edit only: the off-plan watcher logs its own switches, which could otherwise hold news back.
      lastEditAt: bundle.last && bundle.last.userId !== null ? bundle.last.at.getTime() : null,
      turnAlerts: alerts,
      leadMinOf: (userId) => leads.get(userId) ?? 10,
      now,
    });

    const { news } = result;
    if (!news) {
      // Not compared as text: the database keeps an object's keys in its own order.
      if (!isDeepStrictEqual(result.kept, row.announced)) {
        await this.deps.schedules.saveAnnounced(row.id, result.kept);
      }
      return;
    }
    // Saved first, so a restart cannot post it twice; put back if the post fails.
    await this.deps.schedules.saveAnnounced(row.id, result.sent);
    try {
      await bot.api.createMessage(
        row.discordChannelId!,
        planUpdateMessage(news, row.name, memberOf),
      );
    } catch (err) {
      await this.deps.schedules.saveAnnounced(row.id, {
        ...result.kept,
        retryAfter: new Date(now + RETRY_MS).toISOString(),
      });
      await this.deps.bots.report(bot, err);
      return;
    }
    await this.deps.bots.posted(bot);
  }
}

/** Who the plan leaves short of fair share (P8). `checkPlan` does not know about opting out (F5). */
function planShortfalls(bundle: ScheduleBundle): Shortfall[] {
  const { totals, fairShare } = checkPlan(planInputOf(bundle));
  if (!fairShare) return [];
  const optedOut = new Set(bundle.members.filter((m) => m.fairShareOptOut).map((m) => m.userId));
  return totals.flatMap((t) =>
    t.projectedLaps !== null && t.projectedLaps < fairShare.laps && !optedOut.has(t.userId)
      ? [{ userId: t.userId, laps: Math.floor(t.projectedLaps), needed: fairShare.laps }]
      : [],
  );
}

function raceShortfalls({ forecast }: ScheduleTimes): Shortfall[] {
  const needed = forecast.fairShare.value;
  if (needed === null) return [];
  return forecast.fairShare.drivers.flatMap((d) =>
    d.warning && d.userId !== null ? [{ userId: d.userId, laps: d.projected, needed }] : [],
  );
}
