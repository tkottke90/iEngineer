import { expect } from '@playwright/test';
import { CAMERA_DASHBOARD, NOW, raceApi, raceChannels, SCOPE } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'desktop',
  now: NOW,
  api: raceApi(undefined, CAMERA_DASHBOARD),
  channels: raceChannels(undefined, CAMERA_DASHBOARD),
  scope: SCOPE,
  ready: async (page) => {
    await page.getByRole('button', { name: 'Camera' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Camera' }).getByText('TV1').first(),
    ).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('dialog', { name: 'Camera' }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.alignSelf = 'start';
      el.style.flex = 'none';
    });
  },
  region: (page) => page.getByRole('dialog', { name: 'Camera' }),
});
