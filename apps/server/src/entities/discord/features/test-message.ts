import { randomBytes } from 'node:crypto';
import type { DiscordBotStatus } from '@iracing-engineer/types';
import {
  ButtonStyle,
  ComponentType,
  InteractionResponseType,
  type APIInteractionResponse,
  type RESTPostAPIChannelMessageJSONBody,
} from 'discord-api-types/v10';
import type { DiscordBotsDao } from '../../../dao/discord-bots.dao.js';
import { DiscordError } from '../../../errors/discord-error.js';
import type { DiscordBots } from '../bots.js';
import { ephemeral, type ComponentContext, type DiscordFeatures } from '../features.js';
import { discordMessageOf, discordStatusOf } from '../rest.js';

// Send test with Confirm (Docs/Specs/discord-core.md §3): proves that clicks reach the server. The button carries a
// nonce; only the latest test's nonce confirms, so an old test message cannot.

export const TEST_PREFIX = 'test';

export interface TestMessageDeps {
  bots: Pick<DiscordBots, 'botOf' | 'posted' | 'report' | 'statusOf'>;
  features: Pick<DiscordFeatures, 'onComponent'>;
  dao: Pick<DiscordBotsDao, 'findByUser' | 'setTest' | 'confirmTest'>;
  clock?: () => Date;
}

export class TestMessage {
  readonly #clock: () => Date;

  constructor(private readonly deps: TestMessageDeps) {
    this.#clock = deps.clock ?? (() => new Date());
    deps.features.onComponent(TEST_PREFIX, (context) => this.#confirm(context));
  }

  /**
   * Posts the test message to `channelId`, or the bot's own notification channel; its confirmation starts over.
   */
  async send(userId: number, channelId?: string): Promise<DiscordBotStatus> {
    const bot = await this.deps.bots.botOf(userId);
    if (!bot) throw new DiscordError('not_found', 'No bot is connected');
    const target = channelId ?? bot.destination?.channelId;
    if (!target) {
      throw new DiscordError('conflict', 'Choose where notifications go first');
    }
    const nonce = randomBytes(16).toString('base64url');
    const message = await bot.api
      .createMessage(target, testMessage(nonce))
      .catch(async (err: unknown) => {
        await this.deps.bots.report(bot, err);
        const status = discordStatusOf(err);
        throw status === 401
          ? new DiscordError('invalid', 'Discord refused the bot token. Connect the bot again.')
          : status === null
            ? new DiscordError(
                'unavailable',
                `Discord could not be reached: ${discordMessageOf(err)}`,
              )
            : new DiscordError('conflict', `Discord refused the post: ${discordMessageOf(err)}`);
      });
    await this.deps.bots.posted(bot);
    const row = await this.deps.dao.setTest(userId, {
      nonce,
      messageId: message.id,
      sentAt: this.#clock(),
    });
    if (!row) throw new DiscordError('not_found', 'No bot is connected');
    return this.deps.bots.statusOf(row);
  }

  async #confirm({ bot, clicker, data }: ComponentContext): Promise<APIInteractionResponse> {
    const row = await this.deps.dao.findByUser(bot.userId);
    if (!row?.testNonce || row.testNonce !== data) {
      return ephemeral('This test was replaced by a newer one.');
    }
    const at = this.#clock();
    await this.deps.dao.confirmTest(bot.userId, clicker, at);
    return {
      type: InteractionResponseType.UpdateMessage,
      data: {
        content: `Confirmed by ${clicker.name} at <t:${Math.floor(at.getTime() / 1000)}:t>: buttons reach iEngineer.`,
        components: [],
        allowed_mentions: { parse: [] },
      },
    };
  }
}

export function testMessage(nonce: string): RESTPostAPIChannelMessageJSONBody {
  return {
    content: 'Test from iEngineer: press Confirm to check that buttons reach the server.',
    components: [
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Success,
            label: 'Confirm',
            custom_id: `${TEST_PREFIX}:${nonce}`,
          },
        ],
      },
    ],
    allowed_mentions: { parse: [] },
  };
}
