import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscordBot } from '@/models/discord-bot.model';
import { ApiError } from '@/services/api';
import type { DiscordApi } from '@/services/discord.service';
import { botStatus, channel, CHANNEL_ID, GUILD_ID, guild } from '@/testing/discord';
import { DiscordPanel } from './discord-panel';

const copied = vi.hoisted(() => ({ text: [] as string[] }));
vi.mock('@/utilities/clipboard', () => ({
  copyText: async (text: string) => {
    copied.text.push(text);
    return true;
  },
}));

function api(over: Partial<Record<keyof DiscordApi, unknown>> = {}) {
  return {
    get: vi.fn().mockResolvedValue(botStatus()),
    connect: vi.fn().mockResolvedValue(botStatus()),
    disconnect: vi.fn().mockResolvedValue(undefined),
    guilds: vi.fn().mockResolvedValue([guild()]),
    channels: vi.fn().mockResolvedValue([channel()]),
    setDestination: vi.fn().mockResolvedValue(botStatus()),
    sendTest: vi.fn().mockResolvedValue(botStatus()),
    ...over,
  };
}

describe('DiscordPanel', () => {
  const host = document.createElement('div');
  let stub: ReturnType<typeof api>;
  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
  const mount = async (over: Partial<Record<keyof DiscordApi, unknown>> = {}) => {
    stub = api(over);
    const model = new DiscordBot(stub as unknown as DiscordApi);
    act(() => render(<DiscordPanel model={model} />, host));
    // The status first, then the ready steps' own loads (the bot's servers).
    await settle();
    await settle();
  };
  const text = () => host.textContent ?? '';
  const button = (name: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll('button')].find(
      (b) => b.textContent === name || b.getAttribute('aria-label') === name,
    );

  beforeEach(() => {
    document.body.appendChild(host);
    copied.text = [];
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('says when the server has Discord off', async () => {
    await mount({ get: vi.fn().mockRejectedValue(new ApiError(404, 'Not Found', 'off')) });

    expect(text()).toContain('Discord is not set up on this server');
    expect(host.querySelector('form')).toBe(null);
  });

  it('asks for a bot token when no bot is connected, and connects it', async () => {
    await mount({ get: vi.fn().mockRejectedValue(new ApiError(404, 'Not Found', 'not_found')) });
    const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;

    act(() => {
      input.value = ' abc.def ';
      input.dispatchEvent(new Event('input'));
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    });
    await settle();

    expect(stub.connect).toHaveBeenCalledWith('abc.def');
    expect(host.querySelector('[aria-label="1. Bot"]')?.textContent).toContain('Pit Wall');
  });

  it("shows Discord's refusal of a token", async () => {
    await mount({
      get: vi.fn().mockRejectedValue(new ApiError(404, 'Not Found', 'not_found')),
      connect: vi
        .fn()
        .mockRejectedValue(
          new ApiError(400, 'Bad Request', 'invalid', 'Discord refused that token.'),
        ),
    });
    const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    act(() => {
      input.value = 'bad';
      input.dispatchEvent(new Event('input'));
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    });
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Discord refused that token.');
  });

  it('never shows the token, only that it is set', async () => {
    await mount();

    expect(text()).toContain('token set');
    expect(host.querySelector('input[type="password"]')).toBe(null);
  });

  it('gives the endpoint URL to copy, and whether Discord reached it', async () => {
    await mount({
      get: vi.fn().mockResolvedValue(botStatus({ endpointVerifiedAt: '2026-12-21T12:00:00.000Z' })),
    });

    await act(async () => button('Copy the endpoint URL')!.click());

    expect(copied.text).toEqual([botStatus().endpointUrl]);
    expect(text()).toContain('Discord reached the endpoint.');
  });

  it('says buttons will not work without a public address', async () => {
    await mount({ get: vi.fn().mockResolvedValue(botStatus({ endpointUrl: null })) });

    expect(text()).toContain('its buttons will not work');
  });

  it('links the install', async () => {
    await mount();

    const link = host.querySelector<HTMLAnchorElement>(
      'a[href^="https://discord.com/oauth2/authorize"]',
    );
    expect(link?.getAttribute('href')).toBe(botStatus().installUrl);
  });

  it('picks a server, then one of its channels, and saves where notifications go', async () => {
    await mount();
    const [server, channelSelect] = host.querySelectorAll('select');

    act(() => {
      server!.value = GUILD_ID;
      server!.dispatchEvent(new Event('change'));
    });
    await settle();
    expect(stub.channels).toHaveBeenCalledWith(GUILD_ID);
    act(() => {
      channelSelect!.value = CHANNEL_ID;
      channelSelect!.dispatchEvent(new Event('change'));
    });
    await act(async () => {
      host
        .querySelector('form[aria-label="Where notifications go"]')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
    });
    await settle();

    expect(stub.setDestination).toHaveBeenCalledWith(GUILD_ID, CHANNEL_ID);
    expect(text()).toContain('Saved');
  });

  it('asks for the install first when the bot is in no server', async () => {
    await mount({ guilds: vi.fn().mockResolvedValue([]) });

    expect(text()).toContain('The bot is in no server yet');
  });

  it('shows a rejected token and a failed post', async () => {
    await mount({
      get: vi
        .fn()
        .mockResolvedValue(
          botStatus({ tokenRejectedAt: '2026-12-21T12:00:00.000Z', postError: 'Missing Access' }),
        ),
    });

    const alerts = [...host.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
    expect(alerts.some((a) => a?.includes('Discord refused the bot token'))).toBe(true);
    expect(alerts).toContain('The last post failed: Missing Access');
  });

  it('confirms before disconnecting', async () => {
    await mount();

    act(() => button('Disconnect')!.click());
    expect(host.querySelector('dialog[open]')).not.toBe(null);
    expect(stub.disconnect).not.toHaveBeenCalled();
    await act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
        .find((b) => b.textContent === 'Disconnect')!
        .click();
    });
    await settle();

    expect(stub.disconnect).toHaveBeenCalled();
    expect(host.querySelector('input[type="password"]')).not.toBe(null);
  });

  describe('the test step', () => {
    const destination = { guildId: GUILD_ID, channelId: CHANNEL_ID };
    const SENT = '2026-12-21T18:00:00.000Z';

    it('needs a destination first', async () => {
      await mount();

      expect(button('Send test')!.disabled).toBe(true);
      expect(text()).toContain('Choose where notifications go first.');
    });

    it('sends the test and says it waits for a click', async () => {
      const pending = botStatus({
        destination,
        test: { sentAt: SENT, confirmedAt: null, confirmedBy: null },
      });
      await mount({
        get: vi.fn().mockResolvedValue(botStatus({ destination })),
        sendTest: vi.fn().mockResolvedValue(pending),
      });

      await act(async () => button('Send test')!.click());
      await settle();

      expect(stub.sendTest).toHaveBeenCalled();
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Waiting for a click');
    });

    it('says who confirmed the test', async () => {
      await mount({
        get: vi.fn().mockResolvedValue(
          botStatus({
            destination,
            test: { sentAt: SENT, confirmedAt: '2026-12-21T18:00:20.000Z', confirmedBy: 'Alex' },
          }),
        ),
      });

      expect(host.querySelector('[role="status"]')?.textContent).toMatch(
        /^Confirmed by Alex at .+: buttons reach iEngineer\.$/,
      );
    });

    it("shows Discord's refusal of the post", async () => {
      await mount({
        get: vi.fn().mockResolvedValue(botStatus({ destination })),
        sendTest: vi
          .fn()
          .mockRejectedValue(
            new ApiError(409, 'Conflict', 'conflict', 'Discord refused the post: Missing Access'),
          ),
      });

      await act(async () => button('Send test')!.click());
      await settle();

      expect([...host.querySelectorAll('[role="alert"]')].map((a) => a.textContent)).toContain(
        'Discord refused the post: Missing Access',
      );
    });
  });
});
