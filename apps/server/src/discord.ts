import type { Application } from 'express';
import { ScheduleAlertStatus } from './entities/schedules/alert-status.js';
import { discordOauthOf, discordSecretKeyOf, publicUrlOf } from './config.js';
import { DiscordLink } from './entities/discord/oauth.js';
import { DiscordBots } from './entities/discord/bots.js';
import { DiscordFeatures } from './entities/discord/features.js';
import { registerSessionJoined } from './entities/discord/features/session-joined.js';
import { TestMessage } from './entities/discord/features/test-message.js';
import { shownNameOf } from './dto/users.dto.js';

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
  app.discord = { bots, features, testMessage, link };
  return app.discord;
}
