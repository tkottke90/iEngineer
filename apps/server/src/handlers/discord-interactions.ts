import { Router } from 'express';
import {
  InteractionResponseType,
  InteractionType,
  type APIInteraction,
} from 'discord-api-types/v10';
import { ephemeral } from '../entities/discord/features.js';
import { verifyInteraction } from '../entities/discord/signature.js';

/**
 * Where Discord sends each bot's interactions (Docs/Specs/discord-core.md §2, Docs/Specs/contracts/discord.md). Public,
 * since Discord calls it, so the signature is its only authentication: an unknown application, a missing header or a
 * bad signature is 401 before the body is read. Discord sends bad signatures on purpose to check that. The body
 * arrives raw (`express.raw` in createApp), as the signature covers its exact bytes.
 */
export function createDiscordInteractionsRouter(): Router {
  const router = Router();

  router.post('/:applicationId', async (req, res) => {
    const discord = req.app.discord;
    if (!discord) {
      res.status(404).json({ message: 'Discord is not set up on this server' });
      return;
    }
    const bot = await discord.bots.botByApplication(String(req.params.applicationId));
    const body = req.body as unknown;
    if (
      !bot ||
      !Buffer.isBuffer(body) ||
      !verifyInteraction(
        bot.publicKey,
        headerOf(req.headers['x-signature-ed25519']),
        headerOf(req.headers['x-signature-timestamp']),
        body,
      )
    ) {
      res.status(401).json({ message: 'Invalid request signature' });
      return;
    }

    const interaction = JSON.parse(body.toString('utf8')) as APIInteraction;
    switch (interaction.type) {
      case InteractionType.Ping:
        // Discord pings the URL when the owner saves it in the portal.
        await discord.bots.markEndpointVerified(bot.userId);
        res.json({ type: InteractionResponseType.Pong });
        return;
      case InteractionType.MessageComponent:
        res.json(await discord.features.dispatch(bot, interaction));
        return;
      default:
        res.json(ephemeral('This is not supported yet.'));
    }
  });

  return router;
}

function headerOf(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
