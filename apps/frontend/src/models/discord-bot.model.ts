import type { DiscordBotStatus, DiscordChannel, DiscordGuild } from '@iracing-engineer/types';
import { batch, signal, type ReadonlySignal } from '@preact/signals';
import { ApiError } from '@/services/api';
import { discordApi, type DiscordApi } from '@/services/discord.service';
import type { Outcome } from './overlay-list.model';

/**
 * Where the caller's Discord bot stands (Docs/Specs/discord-core.md §1): the server has Discord `off`, the caller has
 * `none`, or it is `ready`.
 */
export type DiscordBotState = 'loading' | 'off' | 'none' | 'ready' | 'error';

/** What a failed request means to the user: the server's words when it gave some (Discord's, for a refused token). */
export function discordError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.serverMessage) return error.serverMessage;
    if (error.status === 404) return 'No bot is connected';
  }
  return "Couldn't reach the server";
}

async function attempt<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, message: discordError(error) };
  }
}

/** How often a pending test is re-read, and for how long (Docs/Specs/discord-core.md §3). */
export const TEST_POLL_MS = 3_000;
export const TEST_WATCH_MS = 120_000;

/** The caller's own Discord bot, for the Preferences Discord tab. Actions never throw. */
export class DiscordBot {
  readonly #state = signal<DiscordBotState>('loading');
  readonly #status = signal<DiscordBotStatus | null>(null);
  readonly #error = signal<string | null>(null);
  readonly #guilds = signal<DiscordGuild[] | null>(null);
  readonly #channels = signal<DiscordChannel[] | null>(null);
  /** The guild whose channels were asked for last: an older answer is dropped. */
  #channelsFor: string | null = null;

  constructor(
    private readonly api: DiscordApi = discordApi,
    private readonly clock: () => number = Date.now,
  ) {}

  get state(): ReadonlySignal<DiscordBotState> {
    return this.#state;
  }

  get status(): ReadonlySignal<DiscordBotStatus | null> {
    return this.#status;
  }

  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }

  get guilds(): ReadonlySignal<DiscordGuild[] | null> {
    return this.#guilds;
  }

  get channels(): ReadonlySignal<DiscordChannel[] | null> {
    return this.#channels;
  }

  async load(): Promise<void> {
    try {
      const status = await this.api.get();
      this.#ready(status);
    } catch (error) {
      batch(() => {
        this.#status.value = null;
        if (error instanceof ApiError && error.status === 404) {
          this.#state.value = error.code === 'off' ? 'off' : 'none';
          this.#error.value = null;
        } else {
          this.#state.value = 'error';
          this.#error.value = discordError(error);
        }
      });
    }
  }

  /** Connects a bot, or replaces its token. */
  async connect(token: string): Promise<Outcome<DiscordBotStatus>> {
    const outcome = await attempt(() => this.api.connect(token));
    if (outcome.ok) {
      batch(() => {
        this.#guilds.value = null;
        this.#channels.value = null;
        this.#ready(outcome.value);
      });
    }
    return outcome;
  }

  async disconnect(): Promise<Outcome<void>> {
    const outcome = await attempt(() => this.api.disconnect());
    if (outcome.ok) {
      batch(() => {
        this.#state.value = 'none';
        this.#status.value = null;
        this.#guilds.value = null;
        this.#channels.value = null;
      });
    }
    return outcome;
  }

  /** The servers the bot is in. */
  async loadGuilds(): Promise<Outcome<DiscordGuild[]>> {
    const outcome = await attempt(() => this.api.guilds());
    if (outcome.ok) this.#guilds.value = outcome.value;
    return outcome;
  }

  /** A server's channels the bot can post in; picking another server first drops this answer. */
  async loadChannels(guildId: string): Promise<Outcome<DiscordChannel[]>> {
    this.#channelsFor = guildId;
    this.#channels.value = null;
    const outcome = await attempt(() => this.api.channels(guildId));
    if (outcome.ok && this.#channelsFor === guildId) this.#channels.value = outcome.value;
    return outcome;
  }

  async setDestination(guildId: string, channelId: string): Promise<Outcome<DiscordBotStatus>> {
    const outcome = await attempt(() => this.api.setDestination(guildId, channelId));
    if (outcome.ok) this.#ready(outcome.value);
    return outcome;
  }

  /** Posts a test message with a Confirm button to the chosen channel. */
  async sendTest(): Promise<Outcome<DiscordBotStatus>> {
    const outcome = await attempt(() => this.api.sendTest());
    if (outcome.ok) this.#ready(outcome.value);
    return outcome;
  }

  /**
   * While the last test waits for its click, re-reads the bot every `TEST_POLL_MS`, for at most `TEST_WATCH_MS`, and
   * stops once it is confirmed. A failed read keeps what is shown. Returns a stop, for an effect's cleanup.
   */
  watchTest(): () => void {
    const deadline = this.clock() + TEST_WATCH_MS;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waiting = () => {
      const test = this.#status.value?.test;
      return !stopped && !!test && !test.confirmedAt && this.clock() < deadline;
    };
    const tick = async () => {
      if (!waiting()) return;
      try {
        this.#ready(await this.api.get());
      } catch {
        // Shown as it was; the next tick tries again.
      }
      if (waiting()) timer = setTimeout(tick, TEST_POLL_MS);
    };
    timer = setTimeout(tick, TEST_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  #ready(status: DiscordBotStatus): void {
    batch(() => {
      this.#status.value = status;
      this.#state.value = 'ready';
      this.#error.value = null;
    });
  }
}
