import type { ScheduleAlertsOff, ScheduleAlertsStatus } from '@iracing-engineer/types';
import type { ScheduleAlertsDao } from '../../dao/schedule-alerts.dao.js';
import type { ScheduleRow } from '../../dao/schedules.dao.js';
import type { UserDao } from '../../dao/users.dao.js';
import type { DiscordBots } from '../discord/bots.js';
import type { ScheduleService } from './schedule-service.js';

export interface ScheduleAlertStatusDeps {
  schedules: Pick<ScheduleService, 'get'>;
  rows: (id: number) => Promise<ScheduleRow>;
  alerts: Pick<ScheduleAlertsDao, 'ofSchedule'>;
  users: Pick<UserDao, 'discordOf'>;
  /** `api.publicUrl`: where Discord reaches the server with a click. */
  publicUrl: () => string | null;
  /** Null while Discord is off. */
  bots: () => Pick<DiscordBots, 'botOf'> | null;
}

/** What a schedule's page shows about its alerts (Docs/Specs/discord-schedule-alerts.md §2), to members only. */
export class ScheduleAlertStatus {
  constructor(private readonly deps: ScheduleAlertStatusDeps) {}

  async statusFor(id: number, userId: number): Promise<ScheduleAlertsStatus> {
    // Members only: `get` refuses anyone else as it does for the schedule itself.
    const detail = await this.deps.schedules.get(id, userId);
    const [row, rows, linked] = await Promise.all([
      this.deps.rows(id),
      this.deps.alerts.ofSchedule(id),
      this.deps.users.discordOf(detail.members.map((m) => m.userId)),
    ]);
    const bot = (await this.deps.bots()?.botOf(row.ownerId)) ?? null;
    return {
      channel:
        row.discordGuildId && row.discordChannelId
          ? { guildId: row.discordGuildId, channelId: row.discordChannelId }
          : null,
      off: this.#off(row, bot),
      buttons: !this.deps.publicUrl()
        ? 'no_public_url'
        : bot && !bot.endpointVerified
          ? 'unverified'
          : 'ok',
      postError: userId === row.ownerId ? (bot?.postError ?? null) : null,
      unlinked: detail.members.map((m) => m.userId).filter((m) => !linked.has(m)),
      alerts: rows
        .filter((a) => a.sentAt !== null && a.replacedAt === null)
        .map((a) => ({
          userId: a.userId,
          slots: [...a.slots],
          acknowledgedAt: a.ackedAt?.toISOString() ?? null,
        })),
    };
  }

  #off(row: ScheduleRow, bot: { tokenRejected: boolean } | null): ScheduleAlertsOff | null {
    if (!this.deps.bots()) return 'off';
    if (row.status === 'completed') return 'completed';
    if (row.discordChannelId === null) return 'no_channel';
    if (!bot) return 'no_bot';
    if (bot.tokenRejected) return 'token_rejected';
    if (row.status !== 'final' && row.status !== 'live') return 'not_final';
    if (row.startsAt === null && row.linkState !== 'linked') return 'no_start';
    return null;
  }
}
