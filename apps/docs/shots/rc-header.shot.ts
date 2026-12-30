import { expect } from '@playwright/test';
import { ADMIN_SCOPE, NOW, raceApi, raceChannels } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=driver',
  viewport: 'desktop',
  now: NOW,
  api: raceApi(),
  channels: raceChannels(),
  scope: ADMIN_SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('combobox', { name: 'Schedule' })).toBeVisible();
  },
  region: (page) => page.getByRole('group', { name: 'View' }).locator('..'),
});
