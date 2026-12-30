import { expect } from '@playwright/test';
import {
  botStatus,
  channel,
  CHANNEL_ID,
  guild,
  GUILD_ID,
} from '../../frontend/src/testing/discord';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/discord',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...preferencesApi(),
    '/api/v1/discord/bot': botStatus({
      endpointVerifiedAt: '2026-05-16T17:40:00Z',
      destination: { guildId: GUILD_ID, channelId: CHANNEL_ID },
      test: {
        sentAt: '2026-05-16T17:45:00Z',
        confirmedAt: '2026-05-16T17:46:00Z',
        confirmedBy: 'Sam',
      },
    }),
    '/api/v1/discord/bot/guilds': [guild()],
    [`/api/v1/discord/bot/guilds/${GUILD_ID}/channels`]: [channel()],
  },
  channels: CHANNELS,
  ready: async (page) => {
    await expect(page.getByText(/^Confirmed by Sam/)).toBeVisible();
    await expect(page.getByLabel('Channel')).toHaveValue(CHANNEL_ID);
  },
  region: (page) => page.getByRole('region', { name: 'Discord', exact: true }),
  // The text in the two selects lands on either of two pixel rows from one run to the next, CI's included: 1,228
  // pixels. Nothing else in the picture may differ by more than that either.
  maxDiffPixels: 1300,
});
