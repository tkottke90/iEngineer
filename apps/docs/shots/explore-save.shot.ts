import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, explorePath, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({ filter: { validForPace: true } });

defineShot(import.meta.url, {
  path: explorePath(Q),
  viewport: 'desktop',
  now: NOW,
  api: exploreApi(Q),
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Result' })).toBeVisible();
    await page.getByRole('button', { name: 'Save as metric' }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill('Race pace');
  },
  region: (page) => page.getByRole('dialog'),
});
