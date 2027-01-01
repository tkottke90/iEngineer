import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { ZodBodyValidator, ZodParamValidator } from '../middleware/validation.js';
import { appUrlOf } from '../config.js';
import { DiscordError } from '../errors/discord-error.js';
import type { Viewer } from '../entities/session-access.js';

export interface DiscordRouterDeps {
  requireUser: RequestHandler;
}

// A Discord id: a snowflake, kept as a string (it is past what a JavaScript number holds exactly).
const Snowflake = z.string().regex(/^\d{17,20}$/, 'Not a Discord id');

export const DiscordConnectSchema = z.object({ token: z.string().trim().min(1).max(200) });
export const DiscordDestinationSchema = z.object({ guildId: Snowflake, channelId: Snowflake });

/** The Discord core, or a 404 while it is off (no `discord.secretKey`). */
function discordOf(req: Request) {
  if (!req.app.discord) throw new DiscordError('off', 'Discord is not set up on this server');
  return req.app.discord;
}

const userOf = (req: Request) => (req.user as Viewer).id;

/**
 * The caller's own bot (Docs/Specs/discord-core.md §4, Docs/Specs/contracts/discord.md): signed-in users, each acting
 * on their own bot only. No route returns the token.
 */
export function createDiscordRouter({ requireUser }: DiscordRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  // Connect Discord (Docs/Specs/discord-schedule-alerts.md §1). Start and callback are page loads, not API calls.
  router.get('/link', async (req, res) => {
    res.json(await discordOf(req).link.status(userOf(req)));
  });

  router.get('/link/start', (req, res) => {
    res.redirect(discordOf(req).link.start(userOf(req)));
  });

  router.get('/link/callback', async (req, res) => {
    const { code, state } = req.query;
    const result = await discordOf(req).link.finish(
      userOf(req),
      typeof code === 'string' ? code : null,
      typeof state === 'string' ? state : '',
    );
    const app = appUrlOf(req.app.config)?.replace(/\/$/, '') ?? '';
    res.redirect(`${app}/preferences/discord?link=${result}`);
  });

  router.delete('/link', async (req, res) => {
    await discordOf(req).link.unlink(userOf(req));
    res.status(204).end();
  });

  router.get('/bot', async (req, res) => {
    res.json(await discordOf(req).bots.status(userOf(req)));
  });

  router.put('/bot', ZodBodyValidator(DiscordConnectSchema), async (req, res) => {
    res.json(await discordOf(req).bots.connect(userOf(req), req.body.token));
  });

  router.delete('/bot', async (req, res) => {
    await discordOf(req).bots.disconnect(userOf(req));
    res.status(204).end();
  });

  router.get('/bot/guilds', async (req, res) => {
    res.json(await discordOf(req).bots.guilds(userOf(req)));
  });

  router.get(
    '/bot/guilds/:guildId/channels',
    ZodParamValidator(z.object({ guildId: Snowflake })),
    async (req, res) => {
      res.json(await discordOf(req).bots.channels(userOf(req), String(req.params.guildId)));
    },
  );

  router.put('/bot/destination', ZodBodyValidator(DiscordDestinationSchema), async (req, res) => {
    const { guildId, channelId } = req.body;
    res.json(await discordOf(req).bots.setDestination(userOf(req), guildId, channelId));
  });

  router.post('/bot/test', async (req, res) => {
    res.json(await discordOf(req).testMessage.send(userOf(req)));
  });

  return router;
}
