import type { Application } from 'express';
import { discordSecretKeyOf, publicUrlOf } from './config.js';
import { DiscordBots } from './entities/discord/bots.js';
import { DiscordFeatures } from './entities/discord/features.js';

/**
 * Attaches the Discord core (Docs/Specs/discord-core.md §2), or leaves it off (`app.discord = null`) without
 * `discord.secretKey`. Features register here, before the server starts, so they hear every session from its start.
 */
export function setupDiscord(app: Application) {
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
  app.discord = { bots, features };
  return app.discord;
}
