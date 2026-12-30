import { expect } from '@playwright/test';
import { NOW } from './fixtures/race-control';
import { scheduleShot } from './fixtures/schedule-live';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=schedule',
  viewport: 'desktop',
  now: NOW,
  ...scheduleShot(14),
  ready: async (page) => {
    await expect(page.getByRole('radiogroup', { name: 'Way to adjust' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Ways to adjust' }),
});
