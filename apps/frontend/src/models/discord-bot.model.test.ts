import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import type { DiscordApi } from '@/services/discord.service';
import { botStatus, channel, GUILD_ID, guild } from '@/testing/discord';
import { DiscordBot, TEST_POLL_MS, TEST_WATCH_MS } from './discord-bot.model';

function api(over: Partial<Record<keyof DiscordApi, unknown>> = {}): DiscordApi {
  return {
    get: vi.fn().mockResolvedValue(botStatus()),
    connect: vi.fn().mockResolvedValue(botStatus()),
    disconnect: vi.fn().mockResolvedValue(undefined),
    guilds: vi.fn().mockResolvedValue([guild()]),
    channels: vi.fn().mockResolvedValue([channel()]),
    setDestination: vi.fn().mockResolvedValue(botStatus()),
    sendTest: vi.fn().mockResolvedValue(botStatus()),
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

  describe('the test message', () => {
    const SENT = '2026-12-21T18:00:00.000Z';
    const pending = botStatus({ test: { sentAt: SENT, confirmedAt: null, confirmedBy: null } });
    const confirmed = botStatus({
      test: { sentAt: SENT, confirmedAt: '2026-12-21T18:00:20.000Z', confirmedBy: 'Alex' },
    });

    afterEach(() => vi.useRealTimers());

    it('takes the sent test from the server', async () => {
      const model = new DiscordBot(api({ sendTest: vi.fn().mockResolvedValue(pending) }));

      await model.sendTest();

      expect(model.status.value?.test?.sentAt).toBe(SENT);
    });

    it('re-reads every 3 s while it waits, and stops once it is confirmed', async () => {
      vi.useFakeTimers();
      const get = vi
        .fn()
        .mockResolvedValueOnce(pending)
        .mockResolvedValueOnce(pending)
        .mockResolvedValue(confirmed);
      const model = new DiscordBot(api({ get }));
      await model.load();
      get.mockClear();

      model.watchTest();
      await vi.advanceTimersByTimeAsync(TEST_POLL_MS - 1);
      expect(get).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(get).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(TEST_POLL_MS * 5);

      expect(get).toHaveBeenCalledTimes(2);
      expect(model.status.value?.test?.confirmedBy).toBe('Alex');
    });

    it('gives up after 2 minutes without a click', async () => {
      vi.useFakeTimers();
      let now = 0;
      const get = vi.fn().mockResolvedValue(pending);
      const model = new DiscordBot(api({ get }), () => now);
      await model.load();
      get.mockClear();

      model.watchTest();
      now = TEST_WATCH_MS;
      await vi.advanceTimersByTimeAsync(TEST_POLL_MS * 3);

      expect(get).not.toHaveBeenCalled();
    });

    it('stops when the page goes', async () => {
      vi.useFakeTimers();
      const get = vi.fn().mockResolvedValue(pending);
      const model = new DiscordBot(api({ get }));
      await model.load();
      get.mockClear();

      const stop = model.watchTest();
      stop();
      await vi.advanceTimersByTimeAsync(TEST_POLL_MS * 3);

      expect(get).not.toHaveBeenCalled();
    });
  });
});
