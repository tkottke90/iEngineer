import { expect } from '@playwright/test';
import {
  EARLIER,
  LAPS,
  NOW,
  raceApi,
  raceChannels,
  SCOPE,
  SESSION_KEY,
} from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...raceApi(),
    [`/api/v1/sessions/${SESSION_KEY}/laps`]: LAPS,
    [`/api/v1/sessions/${SESSION_KEY}/laps/earlier`]: EARLIER,
  },
  channels: raceChannels(),
  scope: SCOPE,
  ready: async (page) => {
    await page.getByRole('tab', { name: 'Laps' }).click();
    await expect(page.getByText('Qualify').first()).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('region', { name: 'Pit plan', exact: true }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.alignSelf = 'start';
      el.style.flex = 'none';
    });
  },
  region: (page) => page.getByRole('region', { name: 'Pit plan', exact: true }),
});
