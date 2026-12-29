import { expect } from '@playwright/test';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/general',
  viewport: 'desktop',
  now: NOW,
  api: preferencesApi(),
  channels: CHANNELS,
  ready: async (page) => {
    await expect(page.getByRole('table', { name: 'Desktop clients' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Desktop clients', exact: true }),
});
