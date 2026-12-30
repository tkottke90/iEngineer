import { expect } from '@playwright/test';
import { NOW } from './fixtures/race-control';
import { scheduleShot } from './fixtures/schedule-live';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=schedule',
  viewport: 'tall',
  now: NOW,
  ...scheduleShot(0),
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Plan vs forecast' })).toBeVisible();
    // As tall as its content, so the picture is neither cut off nor trailed by space.
    await page.getByRole('main').evaluate((el) => {
      el.style.flex = 'none';
      el.style.height = 'auto';
      el.style.overflow = 'visible';
    });
  },
  region: (page) => page.getByRole('main'),
});
