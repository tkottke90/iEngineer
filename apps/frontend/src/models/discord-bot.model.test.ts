import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import type { DiscordApi } from '@/services/discord.service';
import { botStatus, channel, GUILD_ID, guild } from '@/testing/discord';
import { DiscordBot } from './discord-bot.model';

function api(over: Partial<Record<keyof DiscordApi, unknown>> = {}): DiscordApi {
  return {
    get: vi.fn().mockResolvedValue(botStatus()),
    connect: vi.fn().mockResolvedValue(botStatus()),
    disconnect: vi.fn().mockResolvedValue(undefined),
    guilds: vi.fn().mockResolvedValue([guild()]),
    channels: vi.fn().mockResolvedValue([channel()]),
    setDestination: vi.fn().mockResolvedValue(botStatus()),
    ...over,
  } as unknown as DiscordApi;
}

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe('DiscordBot', () => {
  it('is ready with the bot once loaded', async () => {
    const model = new DiscordBot(api());

    await model.load();

    expect(model.state.value).toBe('ready');
    expect(model.status.value?.name).toBe('Pit Wall');
  });

  it('has no bot on a 404', async () => {
    const model = new DiscordBot(
      api({ get: vi.fn().mockRejectedValue(new ApiError(404, 'Not Found', 'not_found')) }),
    );

    await model.load();

    expect(model.state.value).toBe('none');
  });

  it('knows the server has Discord off from its code', async () => {
    const model = new DiscordBot(
      api({ get: vi.fn().mockRejectedValue(new ApiError(404, 'Not Found', 'off')) }),
    );

    await model.load();

    expect(model.state.value).toBe('off');
  });

  it("is an error when the server can't be reached", async () => {
    const model = new DiscordBot(
      api({ get: vi.fn().mockRejectedValue(new TypeError('fetch failed')) }),
    );

    await model.load();

    expect(model.state.value).toBe('error');
    expect(model.error.value).toBe("Couldn't reach the server");
  });

  it("connects a bot and gives Discord's refusal in its words", async () => {
    const connect = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(400, 'Bad Request', 'invalid', 'Discord refused that token.'),
      )
      .mockResolvedValueOnce(botStatus());
    const model = new DiscordBot(api({ connect }));

    expect(await model.connect('bad')).toEqual({
      ok: false,
      message: 'Discord refused that token.',
    });
    expect(await model.connect('good')).toMatchObject({ ok: true });
    expect(model.state.value).toBe('ready');
  });

  it('has no bot after disconnecting', async () => {
    const model = new DiscordBot(api());
    await model.load();

    await model.disconnect();

    expect(model.state.value).toBe('none');
    expect(model.status.value).toBe(null);
  });

  it("keeps only the last server's channels", async () => {
    const first = deferred<unknown>();
    const channels = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce([channel({ name: 'second' })]);
    const model = new DiscordBot(api({ channels }));

    const older = model.loadChannels(GUILD_ID);
    await model.loadChannels('9999999999999999999');
    first.resolve([channel({ name: 'first' })]);
    await older;

    expect(model.channels.value?.map((c) => c.name)).toEqual(['second']);
  });

  it('takes the new destination from the server', async () => {
    const destination = { guildId: GUILD_ID, channelId: '3333333333333333333' };
    const model = new DiscordBot(
      api({ setDestination: vi.fn().mockResolvedValue(botStatus({ destination })) }),
    );

    await model.setDestination(destination.guildId, destination.channelId);

    expect(model.status.value?.destination).toEqual(destination);
  });
});
