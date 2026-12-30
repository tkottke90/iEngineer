import { expect } from '@playwright/test';
import { CAUTION, NOW, raceApi, raceChannels, SCOPE } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'desktop',
  now: NOW,
  api: raceApi(CAUTION),
  channels: raceChannels(CAUTION),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Session' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Session', exact: true }),
});
