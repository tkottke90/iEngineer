import { expect } from '@playwright/test';
import { NOW, PLANNING, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/schedule/4',
  viewport: 'desktop',
  now: NOW,
  api: scheduleApi(PLANNING),
  channels: scheduleChannels(PLANNING),
  ready: async (page) => {
    await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible();
  },
  region: (page) =>
    page
      .getByRole('button', { name: 'Delete' })
      .locator('xpath=ancestor::div[.//button[text()="Draft"]][1]'),
});
