import { expect } from '@playwright/test';
import { NOW, PIT_DASHBOARD, raceApi, raceChannels, SCOPE } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'tall',
  now: NOW,
  api: raceApi(undefined, PIT_DASHBOARD),
  channels: raceChannels(undefined, PIT_DASHBOARD),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Pit now' })).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('region', { name: 'Pit plan', exact: true }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.alignSelf = 'start';
      el.style.flex = 'none';
    });
  },
  region: (page) => page.getByRole('region', { name: 'Pit plan', exact: true }),
});
