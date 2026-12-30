import { expect } from '@playwright/test';
import { NOW, PIT_DASHBOARD, raceApi, raceChannels, SCOPE } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'desktop',
  now: NOW,
  api: raceApi(undefined, PIT_DASHBOARD),
  channels: raceChannels(undefined, PIT_DASHBOARD),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Figures' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Figures', exact: true }),
});
