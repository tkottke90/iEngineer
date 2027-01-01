// A user's own Discord bot, as the server's bot API shows it (Docs/Specs/discord-core.md, Docs/Specs/contracts/discord.md).
// Discord's ids (snowflakes) are strings: they are past what a JavaScript number holds exactly. Times are ISO strings.

/** The caller's bot (`GET /api/v1/discord/bot`). Its token is never returned. */
export interface DiscordBotStatus {
  applicationId: string;
  /** The bot user's name. */
  name: string;
  /** What the owner pastes in the developer portal as the Interactions Endpoint URL; null without `api.publicUrl`. */
  endpointUrl: string | null;
  /** When Discord's first signed PING reached the endpoint. */
  endpointVerifiedAt: string | null;
  /** Installs the bot in a server, with the permissions it needs. */
  installUrl: string;
  /** Where notifications go, once picked. */
  destination: DiscordDestination | null;
  /** When Discord last refused the token; the owner has to give a new one. */
  tokenRejectedAt: string | null;
  /** The last failed post's reason, until a post succeeds. */
  postError: string | null;
  postErrorAt: string | null;
  /** The last test message, and who confirmed it; null before the first. */
  test: DiscordTest | null;
}

/** A test message with a Confirm button (`POST /api/v1/discord/bot/test`). */
export interface DiscordTest {
  sentAt: string;
  confirmedAt: string | null;
  /** The Discord user who pressed Confirm: anyone in the channel. */
  confirmedBy: string | null;
}

export interface DiscordDestination {
  guildId: string;
  channelId: string;
}

/** A Discord server the bot is in. */
export interface DiscordGuild {
  id: string;
  name: string;
}

/** A text channel the bot can be told to post in. */
export interface DiscordChannel {
  id: string;
  name: string;
}

/** `PUT /api/v1/discord/bot`: connect a bot, or replace its token. */
export interface DiscordConnectRequest {
  token: string;
}

/** The caller's connected Discord account (`GET /api/v1/discord/link`, Docs/Specs/discord-schedule-alerts.md §1). */
export interface DiscordLinkStatus {
  /** Whether this server can connect accounts: it has a Discord app for it and a public address. */
  available: boolean;
  account: { name: string } | null;
}

/** Why a schedule sends no alerts (Docs/Specs/discord-schedule-alerts.md §2). */
export type ScheduleAlertsOff =
  | 'off'
  | 'no_channel'
  | 'no_bot'
  | 'token_rejected'
  | 'not_final'
  | 'completed'
  | 'no_start';

/** `GET /api/v1/schedules/:id/alerts`. */
export interface ScheduleAlertsStatus {
  channel: DiscordDestination | null;
  /** Null while alerts are being sent. */
  off: ScheduleAlertsOff | null;
  /** Whether a click on an alert can reach the server; alerts post either way. */
  buttons: 'ok' | 'no_public_url' | 'unverified';
  /** The bot's last failed post, for the owner only. */
  postError: string | null;
  /** Members who have not connected a Discord account. */
  unlinked: number[];
  /** The current alert messages, and who has acknowledged. */
  alerts: { userId: number; slots: number[]; acknowledgedAt: string | null }[];
}

/** `PUT /api/v1/schedules/:id/discord`: where the schedule's alerts post, or nowhere. */
export interface ScheduleChannelRequest {
  destination: DiscordDestination | null;
}

/** The permissions the install link asks for: view channel (1 << 10) and send messages (1 << 11). */
export const DISCORD_BOT_PERMISSIONS = 3072;

/** The link that installs an application's bot in a server (guild install). */
export function discordInstallUrl(applicationId: string): string {
  const url = new URL('https://discord.com/oauth2/authorize');
  url.searchParams.set('client_id', applicationId);
  url.searchParams.set('scope', 'bot');
  url.searchParams.set('permissions', String(DISCORD_BOT_PERMISSIONS));
  url.searchParams.set('integration_type', '0');
  return url.href;
}
