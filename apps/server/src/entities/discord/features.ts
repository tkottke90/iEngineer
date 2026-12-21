import type { NamespacedLogger } from '@tkottke90/logger';
import {
  InteractionResponseType,
  MessageFlags,
  type APIInteractionResponse,
  type APIMessageComponentInteraction,
} from 'discord-api-types/v10';
import type { BotHandle } from './bots.js';

// The registry features plug into (Docs/Specs/discord-core.md §2). A button's custom_id is `<prefix>:<data>`, so a click
// finds its feature for as long as the feature honours its data, across restarts. Commands will register here too.

/** Who pressed a button. Not an iEngineer user: Discord accounts are not linked to them. */
export interface Clicker {
  id: string;
  name: string;
}

export interface ComponentContext {
  bot: BotHandle;
  interaction: APIMessageComponentInteraction;
  clicker: Clicker;
  /** The custom_id after its prefix. */
  data: string;
}

export type ComponentHandler = (context: ComponentContext) => Promise<APIInteractionResponse>;

/** Discord drops an interaction not answered within 3 s; this leaves room for the trip back. */
export const DEFER_AFTER_MS = 2500;

export const CUSTOM_ID_MAX = 100;

export interface DiscordFeaturesDeps {
  logger: NamespacedLogger;
  deferAfterMs?: number;
}

export class DiscordFeatures {
  readonly #components = new Map<string, ComponentHandler>();

  constructor(private readonly deps: DiscordFeaturesDeps) {}

  /** Registers the handler for buttons whose custom_id starts `<prefix>:`. Returns an unregister. */
  onComponent(prefix: string, handler: ComponentHandler): () => void {
    if (!/^[a-z][a-z0-9-]*$/.test(prefix))
      throw new Error(`Bad Discord feature prefix "${prefix}"`);
    if (this.#components.has(prefix))
      throw new Error(`Discord feature "${prefix}" is registered twice`);
    this.#components.set(prefix, handler);
    return () => this.#components.delete(prefix);
  }

  /**
   * Answers a button click. A handler late past `DEFER_AFTER_MS` is answered "deferred update" on its behalf, and its
   * answer then edits the message (or follows up) through the bot.
   */
  async dispatch(
    bot: BotHandle,
    interaction: APIMessageComponentInteraction,
  ): Promise<APIInteractionResponse> {
    const customId = interaction.data.custom_id;
    const split = customId.indexOf(':');
    const prefix = split === -1 ? customId : customId.slice(0, split);
    const handler = this.#components.get(prefix);
    if (!handler) return ephemeral('This button no longer works.');

    const work = handler({
      bot,
      interaction,
      clicker: clickerOf(interaction),
      data: split === -1 ? '' : customId.slice(split + 1),
    }).catch((err: unknown) => {
      this.deps.logger.warn('A Discord feature failed', { prefix, error: String(err) });
      return ephemeral('Something went wrong.');
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), this.deps.deferAfterMs ?? DEFER_AFTER_MS);
    });
    const first = await Promise.race([work, late]);
    clearTimeout(timer);
    if (first !== 'late') return first;

    void work.then((response) => this.#applyLate(bot, interaction, response, prefix));
    return { type: InteractionResponseType.DeferredMessageUpdate };
  }

  async #applyLate(
    bot: BotHandle,
    interaction: APIMessageComponentInteraction,
    response: APIInteractionResponse,
    prefix: string,
  ): Promise<void> {
    try {
      if (response.type === InteractionResponseType.UpdateMessage && response.data) {
        await bot.api.editOriginal(bot.applicationId, interaction.token, response.data);
      } else if (response.type === InteractionResponseType.ChannelMessageWithSource) {
        await bot.api.followUp(bot.applicationId, interaction.token, response.data);
      }
    } catch (err) {
      this.deps.logger.warn('Answering a Discord click late failed', {
        prefix,
        error: String((err as Error)?.message ?? err),
      });
    }
  }
}

/** A message only the clicker sees. */
export function ephemeral(content: string): APIInteractionResponse {
  return {
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content, flags: MessageFlags.Ephemeral },
  };
}

function clickerOf(interaction: APIMessageComponentInteraction): Clicker {
  const user = interaction.member?.user ?? interaction.user;
  return { id: user?.id ?? 'unknown', name: user?.global_name ?? user?.username ?? 'Someone' };
}
