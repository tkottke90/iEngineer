import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, explorePath, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({ groupBy: ['driver'], filter: { validForPace: true, cars: ['player'] } });

defineShot(import.meta.url, {
  path: explorePath(Q),
  viewport: 'desktop',
  now: NOW,
  api: exploreApi(Q),
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Result' })).toBeVisible();
    // Wrapped, or the buttons are unreadably small in the docs.
    await page.getByRole('toolbar', { name: 'Query' }).evaluate((el) => {
      el.style.maxWidth = '520px';
      el.style.padding = '12px';
    });
  },
  region: (page) => page.getByRole('toolbar', { name: 'Query' }),
});
