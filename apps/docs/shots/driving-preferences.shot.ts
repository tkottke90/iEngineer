import { expect } from '@playwright/test';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/driving',
  viewport: 'desktop',
  now: NOW,
  api: preferencesApi(
    {},
    {
      driving: {
        preferredHours: [18, 19, 20, 21, 22],
        timeZone: 'America/New_York',
        targetStints: 3,
      },
    },
  ),
  channels: CHANNELS,
  ready: async (page) => {
    await expect(page.getByRole('button', { name: '20:00', pressed: true })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Driving preferences', exact: true }),
});
