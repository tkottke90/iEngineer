import type { DiscordBotStatus, DiscordChannel, DiscordGuild } from '@iracing-engineer/types';

export const APP_ID = '1111111111111111111';
export const GUILD_ID = '2222222222222222222';
export const CHANNEL_ID = '3333333333333333333';

/** The caller's bot as the server reports it: connected, nothing chosen yet. */
export function botStatus(over: Partial<DiscordBotStatus> = {}): DiscordBotStatus {
  return {
    applicationId: APP_ID,
    name: 'Pit Wall',
    endpointUrl: `https://iengineer.example.com/api/v1/discord/interactions/${APP_ID}`,
    endpointVerifiedAt: null,
    installUrl: `https://discord.com/oauth2/authorize?client_id=${APP_ID}&scope=bot&permissions=3072&integration_type=0`,
    destination: null,
    tokenRejectedAt: null,
    postError: null,
    postErrorAt: null,
    test: null,
    ...over,
  };
}

export function guild(over: Partial<DiscordGuild> = {}): DiscordGuild {
  return { id: GUILD_ID, name: 'Team server', ...over };
}

export function channel(over: Partial<DiscordChannel> = {}): DiscordChannel {
  return { id: CHANNEL_ID, name: 'race-alerts', ...over };
}
