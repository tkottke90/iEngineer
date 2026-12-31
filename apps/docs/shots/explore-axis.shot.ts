import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, explorePath, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({ axis: 'lap', filter: { validForPace: true, cars: ['player'] } });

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
      .getByRole('button', { name: /^axis/i })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: 'Edit axis' })).toBeVisible();
  },
  region: (page) => page.getByRole('dialog', { name: 'Edit axis' }),
});
