import { expect } from 'chai';
import { DISCORD_BOT_PERMISSIONS, discordInstallUrl } from '../src/discord.js';

describe('discordInstallUrl', () => {
  it('installs the application as a bot in a server, with view channel and send messages', () => {
    const url = new URL(discordInstallUrl('1234567890123456789'));

    expect(url.origin + url.pathname).to.equal('https://discord.com/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).to.deep.equal({
      client_id: '1234567890123456789',
      scope: 'bot',
      permissions: '3072',
      integration_type: '0',
    });
  });

  it('asks for exactly view channel and send messages', () => {
    expect(DISCORD_BOT_PERMISSIONS).to.equal((1 << 10) | (1 << 11));
  });
});
