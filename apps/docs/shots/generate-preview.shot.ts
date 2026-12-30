import { expect } from '@playwright/test';
import { NOW, PLANNING, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/schedule/4/generate',
  viewport: 'tall',
  now: NOW,
  api: scheduleApi(PLANNING),
  channels: scheduleChannels(PLANNING),
  ready: async (page) => {
    await expect(page.getByRole('region', { name: /^Preview/ })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: /^Preview/ }),
});
