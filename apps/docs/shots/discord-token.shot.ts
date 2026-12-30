import { expect } from '@playwright/test';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot, Reply } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/discord',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...preferencesApi(),
    '/api/v1/discord/bot': new Reply(404, {}),
  },
  channels: CHANNELS,
  ready: async (page) => {
    await expect(page.getByLabel('Bot token')).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Discord', exact: true }),
});
