import { expect } from '@playwright/test';
import { NOW, raceApi } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=driver',
  viewport: 'desktop',
  now: NOW,
  api: raceApi(),
  channels: {},
  parked: ['dashboard', 'race'],
  ready: async (page) => {
    await expect(page.getByText(/^No live session for you/)).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Driver' }),
});
