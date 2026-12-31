import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, explorePath, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({});

defineShot(import.meta.url, {
  path: explorePath(Q),
  viewport: 'desktop',
  now: NOW,
  api: exploreApi(Q),
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Result' })).toBeVisible();
    // A closed list cannot show its choices; drawn open, it can.
    await page.getByRole('combobox', { name: 'Examples' }).evaluate((el) => {
      (el as HTMLSelectElement).size = 14;
    });
  },
  region: (page) => page.getByRole('listbox', { name: 'Examples' }),
});
