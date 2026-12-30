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
    await expect(page.getByRole('button', { name: 'Apply' }).first()).toBeVisible();
    // As tall as its content, so the picture is neither cut off nor trailed by space.
    await page.getByRole('main').evaluate((el) => {
      el.style.flex = 'none';
      el.style.height = 'auto';
      el.style.overflow = 'visible';
    });
  },
  region: (page) => page.getByRole('main'),
});
