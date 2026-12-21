import { describe, expect, it, vi } from 'vitest';
import {
  connectDiscordBot,
  disconnectDiscordBot,
  getDiscordBot,
  listDiscordChannels,
  listDiscordGuilds,
  sendDiscordTest,
  setDiscordDestination,
} from './discord.service';

describe('discord service', () => {
  it('sends each call to the bot routes', async () => {
    const send = vi.fn().mockResolvedValue({});

    await getDiscordBot(send);
    await connectDiscordBot('abc.def', send);
    await disconnectDiscordBot(send);
    await listDiscordGuilds(send);
    await listDiscordChannels('2222222222222222222', send);
    await setDiscordDestination('2222222222222222222', '3333333333333333333', send);
    await sendDiscordTest(send);

    expect(send.mock.calls).toEqual([
      ['GET', '/api/v1/discord/bot'],
      ['PUT', '/api/v1/discord/bot', { token: 'abc.def' }],
      ['DELETE', '/api/v1/discord/bot'],
      ['GET', '/api/v1/discord/bot/guilds'],
      ['GET', '/api/v1/discord/bot/guilds/2222222222222222222/channels'],
      [
        'PUT',
        '/api/v1/discord/bot/destination',
        { guildId: '2222222222222222222', channelId: '3333333333333333333' },
      ],
      ['POST', '/api/v1/discord/bot/test'],
    ]);
  });
});
