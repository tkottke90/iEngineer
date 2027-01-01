import { REST } from '@discordjs/rest';
import {
  ChannelType,
  Routes,
  type APIApplication,
  type APIInteractionResponseCallbackData,
  type APIMessage,
  type RESTGetAPICurrentUserGuildsResult,
  type RESTGetAPIGuildChannelsResult,
  type RESTPatchAPIChannelMessageJSONBody,
  type RESTPostAPIChannelMessageJSONBody,
} from 'discord-api-types/v10';

// Every call that reaches Discord goes through this object so tests can stub it: Sinon cannot replace ESM named
// exports. A REST client keeps Discord's per-route rate-limit buckets and retries a 429 itself.
export const discordRest = {
  create: (token: string): REST => new REST({ version: '10' }).setToken(token),
};

/** The channel types a bot can be told to post in: text and announcement. */
export const POSTABLE_CHANNELS: readonly ChannelType[] = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
];

/** The Discord calls the core makes, typed, over one bot's REST client. */
export function discordApi(rest: REST) {
  return {
    /** The token's own application: its id, public key (`verify_key`) and bot user. */
    application: () => rest.get(Routes.currentApplication()) as Promise<APIApplication>,
    guilds: () => rest.get(Routes.userGuilds()) as Promise<RESTGetAPICurrentUserGuildsResult>,
    channels: (guildId: string) =>
      rest.get(Routes.guildChannels(guildId)) as Promise<RESTGetAPIGuildChannelsResult>,
    createMessage: (channelId: string, body: RESTPostAPIChannelMessageJSONBody) =>
      rest.post(Routes.channelMessages(channelId), { body }) as Promise<APIMessage>,
    editMessage: (channelId: string, messageId: string, body: RESTPatchAPIChannelMessageJSONBody) =>
      rest.patch(Routes.channelMessage(channelId, messageId), { body }) as Promise<APIMessage>,
    /** Edits the message an interaction came from, after a deferred answer; the interaction's token authorises it. */
    editOriginal: (
      applicationId: string,
      interactionToken: string,
      body: APIInteractionResponseCallbackData,
    ) =>
      rest.patch(Routes.webhookMessage(applicationId, interactionToken), {
        body,
        auth: false,
      }) as Promise<APIMessage>,
    /** A further message for an interaction, after a deferred answer; ephemeral with flag 64. */
    followUp: (
      applicationId: string,
      interactionToken: string,
      body: APIInteractionResponseCallbackData,
    ) =>
      rest.post(Routes.webhook(applicationId, interactionToken), {
        body,
        auth: false,
      }) as Promise<APIMessage>,
  };
}

export type DiscordApi = ReturnType<typeof discordApi>;

/**
 * The HTTP status of a failed Discord call, or null when Discord gave none (the network, a timeout). Read from the error
 * rather than by class, as `isXError` elsewhere.
 */
export function discordStatusOf(err: unknown): number | null {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
}

/**
 * What to tell the owner about a failed call: Discord's own message. Never the error object itself, whose request URL
 * can hold an interaction token.
 */
export function discordMessageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Discord could not be reached';
}
