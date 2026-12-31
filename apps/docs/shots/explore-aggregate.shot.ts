import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, explorePath, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({ groupBy: ['driver'] });

defineShot(import.meta.url, {
  path: explorePath(Q),
  viewport: 'desktop',
  now: NOW,
  api: exploreApi(Q),
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Result' })).toBeVisible();
    await page
      .getByRole('toolbar', { name: 'Query' })
      .getByRole('button', { name: /^aggregate/i })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: 'Edit aggregate' })).toBeVisible();
  },
  region: (page) => page.getByRole('dialog', { name: 'Edit aggregate' }),
});
