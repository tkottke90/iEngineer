import { expect } from '@playwright/test';
import { IMPOSSIBLE, NOW, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/schedule/4/generate',
  viewport: 'desktop',
  now: NOW,
  api: scheduleApi(IMPOSSIBLE),
  channels: scheduleChannels(IMPOSSIBLE),
  ready: async (page) => {
    await expect(page.getByRole('alert', { name: 'No plan' })).toBeVisible();
  },
  region: (page) => page.getByRole('alert', { name: 'No plan' }),
});
