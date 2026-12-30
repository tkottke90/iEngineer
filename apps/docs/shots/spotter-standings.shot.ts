import { expect } from '@playwright/test';
import { NOW, raceApi, raceChannels, SCOPE } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'desktop',
  now: NOW,
  api: raceApi(),
  channels: raceChannels(),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Standings' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Standings', exact: true }),
});
