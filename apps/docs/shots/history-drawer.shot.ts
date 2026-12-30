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
    await page.getByRole('button', { name: 'All history' }).click();
    await expect(page.getByRole('dialog', { name: 'History' })).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('dialog', { name: 'History' }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.maxHeight = 'none';
    });
  },
  region: (page) => page.getByRole('dialog', { name: 'History' }),
});
