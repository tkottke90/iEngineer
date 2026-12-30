import { expect } from '@playwright/test';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/general',
  viewport: 'desktop',
  now: NOW,
  api: preferencesApi({
    iracingPending: { id: '100002', name: 'J Hayes', reason: 'different' },
  }),
  channels: CHANNELS,
  ready: async (page) => {
    await expect(page.getByRole('button', { name: 'Use this account' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'iRacing account', exact: true }),
});
