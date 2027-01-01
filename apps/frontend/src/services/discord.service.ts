import type {
  DiscordBotStatus,
  DiscordChannel,
  DiscordGuild,
  DiscordLinkStatus,
} from '@iracing-engineer/types';
import { request, type Requester } from './schedules.service';

// The caller's own Discord bot (Docs/Specs/discord-core.md §4, Docs/Specs/contracts/discord.md). Every route is 404
// while the server has Discord off; GET /bot is also 404 while no bot is connected.

const BOT = '/api/v1/discord/bot';

export function getDiscordBot(send: Requester = request): Promise<DiscordBotStatus> {
  return send('GET', BOT);
}

export function connectDiscordBot(
  token: string,
  send: Requester = request,
): Promise<DiscordBotStatus> {
  return send('PUT', BOT, { token });
}

export function disconnectDiscordBot(send: Requester = request): Promise<void> {
  return send('DELETE', BOT);
}

export function listDiscordGuilds(send: Requester = request): Promise<DiscordGuild[]> {
  return send('GET', `${BOT}/guilds`);
}

export function listDiscordChannels(
  guildId: string,
  send: Requester = request,
): Promise<DiscordChannel[]> {
  return send('GET', `${BOT}/guilds/${encodeURIComponent(guildId)}/channels`);
}

export function setDiscordDestination(
  guildId: string,
  channelId: string,
  send: Requester = request,
): Promise<DiscordBotStatus> {
  return send('PUT', `${BOT}/destination`, { guildId, channelId });
}

/** Posts a test message with a Confirm button to the chosen channel. */
export function sendDiscordTest(send: Requester = request): Promise<DiscordBotStatus> {
  return send('POST', `${BOT}/test`);
}

const LINK = '/api/v1/discord/link';

/** A page load, not a fetch: the server redirects on to Discord. */
export const DISCORD_LINK_START = `${LINK}/start`;

export function getDiscordLink(send: Requester = request): Promise<DiscordLinkStatus> {
  return send('GET', LINK);
}

export function unlinkDiscord(send: Requester = request): Promise<void> {
  return send('DELETE', LINK);
}

export const discordApi = {
  get: getDiscordBot,
  connect: connectDiscordBot,
  disconnect: disconnectDiscordBot,
  guilds: listDiscordGuilds,
  channels: listDiscordChannels,
  setDestination: setDiscordDestination,
  sendTest: sendDiscordTest,
};

export type DiscordApi = typeof discordApi;
