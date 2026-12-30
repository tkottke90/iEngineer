import { expect } from '@playwright/test';
import { MANY_EVENTS, NOW, raceApi, raceChannels, SCOPE } from './fixtures/race-control';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'tall',
  now: NOW,
  api: raceApi(),
  channels: raceChannels(undefined, undefined, MANY_EVENTS),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('list', { name: 'Race events, newest first' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Events', exact: true }),
});
