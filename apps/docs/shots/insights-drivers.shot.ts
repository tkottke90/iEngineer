import { expect } from '@playwright/test';
import { NOW, raceApi, raceChannels, SCOPE, SESSION_KEY, TEAM } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...raceApi(),
    [`/api/v1/sessions/${SESSION_KEY}/team`]: TEAM,
  },
  channels: raceChannels(),
  scope: SCOPE,
  ready: async (page) => {
    await page.getByRole('button', { name: 'Insights' }).click();
    await page.getByRole('tab', { name: 'Drivers' }).click();
    await expect(page.getByRole('table', { name: 'Driver performance' })).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('dialog', { name: 'Insights' }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.alignSelf = 'start';
      el.style.flex = 'none';
    });
  },
  region: (page) => page.getByRole('dialog', { name: 'Insights' }),
});
