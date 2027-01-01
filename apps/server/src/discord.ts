import type { Application } from 'express';
import { ScheduleAlertStatus } from './entities/schedules/alert-status.js';
import { discordOauthOf, discordSecretKeyOf, publicUrlOf } from './config.js';
import { DiscordLink } from './entities/discord/oauth.js';
import { DiscordBots } from './entities/discord/bots.js';
import { DiscordFeatures } from './entities/discord/features.js';
import { registerSessionJoined } from './entities/discord/features/session-joined.js';
import { TestMessage } from './entities/discord/features/test-message.js';
import { registerRepairButtons } from './entities/discord/features/repair-alerts.js';
import { RepairAlerter } from './entities/schedules/repair-alerter.js';
import { registerAlertButton } from './entities/discord/features/schedule-alerts.js';
import { AlertRunner } from './entities/schedules/alert-runner.js';
import { AlertTimes } from './entities/schedules/alert-times.js';
import { PlanUpdater } from './entities/schedules/plan-updater.js';
import { shownNameOf } from './dto/users.dto.js';
import { scheduleRoom } from './schedules.js';
import { baseOfKey } from './utils/schedule-link.utils.js';

/**
 * Attaches the Discord core (Docs/Specs/discord-core.md §2), or leaves it off (`app.discord = null`) without
 * `discord.secretKey`. Features register here, before the server starts, so they hear every session from its start.
 */
export function setupDiscord(app: Application) {
  app.scheduleAlertStatus = new ScheduleAlertStatus({
    schedules: app.schedules,
    rows: async (id) => (await app.dao.schedules.detail(id))!.row,
    alerts: app.dao.scheduleAlerts,
    users: app.dao.users,
    publicUrl: () => publicUrlOf(app.config),
    bots: () => app.discord?.bots ?? null,
  });
  const key = discordSecretKeyOf(app.config);
  const logger = app.logger.createChildLogger('discord');
  if (!key) {
    app.discord = null;
    logger.info('Discord is off: set discord.secretKey to turn it on');
    return null;
  }
  const bots = new DiscordBots({
    dao: app.dao.discordBots,
    key,
    publicUrl: () => publicUrlOf(app.config),
    logger,
  });
  const features = new DiscordFeatures({ logger });
  const testMessage = new TestMessage({ bots, features, dao: app.dao.discordBots });
  registerSessionJoined({
    bots,
    dao: app.dao.discordBots,
    membership: app.sessionMembership,
    sessionInfoOf: (key) => app.sessions.get(key)?.telemetry.sessionInfo ?? null,
    nameOf: async (userId) => {
      const user = await app.dao.users.findById(userId);
      return user ? shownNameOf(user) : null;
    },
    logger,
  });
  const link = new DiscordLink({
    key,
    oauth: discordOauthOf(app.config),
    publicUrl: () => publicUrlOf(app.config),
    users: app.dao.users,
    logger,
  });
  const changed = (id: number) =>
    app.channels?.publish(scheduleRoom(id), {
      type: 'schedule:update',
      details: { id, kind: 'alerts' },
    });
  registerAlertButton({
    features,
    alerts: app.dao.scheduleAlerts,
    users: app.dao.users,
    ownerOf: async (id) => (await app.dao.schedules.detail(id))?.row.ownerId ?? null,
    acknowledged: changed,
  });
  const planUpdates = new PlanUpdater({ schedules: app.dao.schedules, bots });
  const repairs = new RepairAlerter({
    schedules: app.dao.schedules,
    bots,
    actuals: app.scheduleActuals,
  });
  registerRepairButtons({
    features,
    users: app.dao.users,
    scheduleOf: async (id) => {
      const bundle = await app.dao.schedules.detail(id);
      return (
        bundle && {
          ownerId: bundle.row.ownerId,
          name: bundle.row.name,
          memberIds: bundle.members.map((m) => m.userId),
        }
      );
    },
    actuals: app.scheduleActuals,
  });
  const alerts = new AlertRunner({
    planUpdates,
    repairs,
    schedules: app.dao.schedules,
    alerts: app.dao.scheduleAlerts,
    users: app.dao.users,
    bots,
    times: new AlertTimes({
      forecast: app.scheduleForecast,
      race: (id) => app.scheduleActuals.raceOf(id),
      session: (key) => app.sessions.get(key) ?? undefined,
      save: (id, times) => app.dao.schedules.saveAlertTimes(id, times),
    }),
    changed,
    logger,
  });
  // A stop can be the handover, so it is looked at when it begins rather than at the next check.
  app.raceEvents.onPublish((event) => {
    if (!/:pit_entry$/.test(event.type)) return;
    for (const s of app.scheduleLinks.linkedOn(baseOfKey(event.sessionId))) {
      if (s.carIdx === event.carIdx) void alerts.run(s.id);
    }
  });
  // Going off plan is news that does not wait for the next check.
  app.scheduleOffPlan.onTransition((t) => void alerts.run(t.id));
  app.discord = { bots, features, testMessage, link, alerts };
  return app.discord;
}
