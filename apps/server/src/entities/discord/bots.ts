import type { REST } from '@discordjs/rest';
import type { NamespacedLogger } from '@tkottke90/logger';
import {
  discordInstallUrl,
  type DiscordBotStatus,
  type DiscordChannel,
  type DiscordDestination,
  type DiscordGuild,
} from '@iracing-engineer/types';
import type { DiscordBotRow, DiscordBotsDao } from '../../dao/discord-bots.dao.js';
import { DiscordError, toDiscordError } from '../../errors/discord-error.js';
import { isUniqueViolation } from '../../utils/sql-errors.utils.js';
import {
  discordApi,
  discordMessageOf,
  discordRest,
  discordStatusOf,
  POSTABLE_CHANNELS,
  type DiscordApi,
} from './rest.js';
import { decryptToken, encryptToken } from './secrets.js';

/**
 * One user's bot, as features use it (Docs/Specs/discord-core.md §2). Features never hold a token or build a client:
 * they get a handle. A gateway session, if a feature ever needs one, is another field here.
 */
export interface BotHandle {
  userId: number;
  applicationId: string;
  name: string;
  publicKey: string;
  destination: DiscordDestination | null;
  /** Discord refused the token: features skip the bot until the owner gives a new one. */
  tokenRejected: boolean;
  /** A post has failed since the last success. */
  hasPostError: boolean;
  /** That failure's reason, for the owner. */
  postError: string | null;
  /** Discord's signed PING has reached the endpoint: clicks can arrive. */
  endpointVerified: boolean;
  rest: REST;
  api: DiscordApi;
}

export interface DiscordBotsDeps {
  dao: DiscordBotsDao;
  /** `discord.secretKey`, which seals the tokens. */
  key: Buffer;
  /** `api.publicUrl`: where Discord reaches the interactions endpoint, or null when unset. */
  publicUrl: () => string | null;
  logger: NamespacedLogger;
}

/** Each user's Discord bot: connecting it, where it posts, and handles for features (Docs/Specs/discord-core.md). */
export class DiscordBots {
  // REST clients by user, kept while the token is: each holds Discord's rate-limit buckets for its bot.
  readonly #clients = new Map<number, { sealed: string; rest: REST }>();

  constructor(private readonly deps: DiscordBotsDeps) {}

  async botOf(userId: number): Promise<BotHandle | null> {
    const row = await this.deps.dao.findByUser(userId);
    return row && this.#handle(row);
  }

  async botByApplication(applicationId: string): Promise<BotHandle | null> {
    const row = await this.deps.dao.findByApplication(applicationId);
    return row && this.#handle(row);
  }

  /** Connects the user's bot, or replaces its token, after asking Discord whose token it is. */
  async connect(userId: number, token: string): Promise<DiscordBotStatus> {
    const api = discordApi(discordRest.create(token));
    const app = await api.application().catch((err: unknown) => {
      throw discordStatusOf(err) === 401
        ? new DiscordError('invalid', 'Discord refused that token. Copy the bot token again.')
        : new DiscordError(
            'unavailable',
            `Discord could not check the token: ${discordMessageOf(err)}`,
          );
    });
    if (!app.id || !app.verify_key) {
      throw new DiscordError('invalid', 'That token does not belong to an application');
    }
    try {
      const row = await this.deps.dao.connect(userId, {
        applicationId: app.id,
        publicKey: app.verify_key,
        tokenEncrypted: encryptToken(this.deps.key, token),
        botName: app.bot?.username ?? app.name,
      });
      this.#clients.delete(userId);
      return this.statusOf(row);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new DiscordError('conflict', 'Another account has already connected this bot');
      }
      throw toDiscordError(err);
    }
  }

  async status(userId: number): Promise<DiscordBotStatus> {
    return this.statusOf(await this.#rowOf(userId));
  }

  async disconnect(userId: number): Promise<void> {
    if (!(await this.deps.dao.delete(userId))) throw noBot();
    this.#clients.delete(userId);
  }

  /** The servers the bot is in. */
  async guilds(userId: number): Promise<DiscordGuild[]> {
    const bot = this.#handle(await this.#rowOf(userId));
    const guilds = await bot.api.guilds().catch((err) => this.#fail(bot, err));
    return guilds.map((g) => ({ id: g.id, name: g.name }));
  }

  /** A server's channels the bot can be told to post in, in Discord's order. */
  async channels(userId: number, guildId: string): Promise<DiscordChannel[]> {
    const bot = this.#handle(await this.#rowOf(userId));
    const channels = await bot.api.channels(guildId).catch((err) => this.#fail(bot, err));
    return channels
      .filter((c) => POSTABLE_CHANNELS.includes(c.type))
      .sort((a, b) => positionOf(a) - positionOf(b))
      .map((c) => ({ id: c.id, name: c.name ?? c.id }));
  }

  /** Refuses unless the user's bot is in that server and the channel is one it can post in. */
  async assertPostable(userId: number, guildId: string, channelId: string): Promise<void> {
    if (!(await this.guilds(userId)).some((g) => g.id === guildId)) {
      throw new DiscordError('invalid', 'The bot is not in that server');
    }
    if (!(await this.channels(userId, guildId)).some((c) => c.id === channelId)) {
      throw new DiscordError('invalid', 'The bot cannot post in that channel');
    }
  }

  /** Where notifications go: refused unless the bot is in that server and the channel is one it can post in. */
  async setDestination(
    userId: number,
    guildId: string,
    channelId: string,
  ): Promise<DiscordBotStatus> {
    await this.assertPostable(userId, guildId, channelId);
    const row = await this.deps.dao.setDestination(userId, guildId, channelId);
    if (!row) throw noBot();
    return this.statusOf(row);
  }

  /** Discord's signed PING reached the endpoint: the owner pasted the URL in the portal. */
  async markEndpointVerified(userId: number): Promise<void> {
    await this.deps.dao.markEndpointVerified(userId);
  }

  /**
   * A post or call for a feature failed. A refused token (401) is recorded, so the owner is asked for a new one; a
   * refused post (403, 404: no access, the channel gone) is recorded for the page. Never throws.
   */
  async report(bot: BotHandle, err: unknown): Promise<void> {
    const status = discordStatusOf(err);
    const message = discordMessageOf(err);
    try {
      if (status === 401) {
        this.#clients.delete(bot.userId);
        await this.deps.dao.markTokenRejected(bot.userId);
      } else if (status === 403 || status === 404) {
        await this.deps.dao.setPostError(bot.userId, message);
      }
    } catch (writeErr) {
      this.deps.logger.warn('Recording a Discord failure failed', { error: String(writeErr) });
    }
    this.deps.logger.warn('A Discord call failed', { userId: bot.userId, status, message });
  }

  /** A post went through: a past failure no longer applies. */
  async posted(bot: BotHandle): Promise<void> {
    if (!bot.hasPostError) return;
    await this.deps.dao.clearPostError(bot.userId).catch((err: unknown) => {
      this.deps.logger.warn('Clearing a Discord post error failed', { error: String(err) });
    });
  }

  statusOf(row: DiscordBotRow): DiscordBotStatus {
    const publicUrl = this.deps.publicUrl();
    return {
      applicationId: row.applicationId,
      name: row.botName,
      endpointUrl: publicUrl
        ? `${publicUrl}/api/v1/discord/interactions/${row.applicationId}`
        : null,
      endpointVerifiedAt: iso(row.endpointVerifiedAt),
      installUrl: discordInstallUrl(row.applicationId),
      destination:
        row.guildId && row.channelId ? { guildId: row.guildId, channelId: row.channelId } : null,
      tokenRejectedAt: iso(row.tokenRejectedAt),
      postError: row.postError,
      postErrorAt: iso(row.postErrorAt),
      test: row.testSentAt
        ? {
            sentAt: row.testSentAt.toISOString(),
            confirmedAt: iso(row.confirmedAt),
            confirmedBy: row.confirmedByName,
          }
        : null,
    };
  }

  async #rowOf(userId: number): Promise<DiscordBotRow> {
    const row = await this.deps.dao.findByUser(userId).catch((err: unknown) => {
      throw toDiscordError(err);
    });
    if (!row) throw noBot();
    return row;
  }

  #handle(row: DiscordBotRow): BotHandle {
    let client = this.#clients.get(row.userId);
    if (client?.sealed !== row.tokenEncrypted) {
      client = {
        sealed: row.tokenEncrypted,
        rest: discordRest.create(decryptToken(this.deps.key, row.tokenEncrypted)),
      };
      this.#clients.set(row.userId, client);
    }
    return {
      userId: row.userId,
      applicationId: row.applicationId,
      name: row.botName,
      publicKey: row.publicKey,
      destination:
        row.guildId && row.channelId ? { guildId: row.guildId, channelId: row.channelId } : null,
      tokenRejected: row.tokenRejectedAt !== null,
      hasPostError: row.postError !== null,
      postError: row.postError,
      endpointVerified: row.endpointVerifiedAt !== null,
      rest: client.rest,
      api: discordApi(client.rest),
    };
  }

  /** An owner's call to Discord failed: record it as a feature's would be, and say why. */
  async #fail(bot: BotHandle, err: unknown): Promise<never> {
    await this.report(bot, err);
    throw discordStatusOf(err) === 401
      ? new DiscordError('invalid', 'Discord refused the bot token. Connect the bot again.')
      : new DiscordError('unavailable', `Discord: ${discordMessageOf(err)}`);
  }
}

function noBot(): DiscordError {
  return new DiscordError('not_found', 'No bot is connected');
}

/** A guild channel's place in Discord's list; every guild channel has one. */
function positionOf(channel: object): number {
  return (channel as { position?: number }).position ?? 0;
}

function iso(at: Date | null): string | null {
  return at ? at.toISOString() : null;
}
