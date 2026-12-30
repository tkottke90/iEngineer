import { expect } from '@playwright/test';
import { LIST_API, LIST_CHANNELS, NOW } from './fixtures/scheduler';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/schedule',
  viewport: 'desktop',
  now: NOW,
  api: LIST_API,
  channels: LIST_CHANNELS,
  ready: async (page) => {
    await expect(page.getByText('Road Atlanta 10 Hours').first()).toBeVisible();
    // As tall as its content, so the picture is neither cut off nor trailed by space.
    await page.getByRole('main').evaluate((el) => {
      el.style.flex = 'none';
      el.style.height = 'auto';
      el.style.overflow = 'visible';
    });
  },
  region: (page) => page.getByRole('main'),
});
