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
    await page.getByRole('button', { name: /^Account menu/ }).click();
    await expect(page.getByRole('link', { name: 'Preferences', exact: true })).toBeVisible();
  },
  region: (page) => page.locator('#user-menu'),
});
