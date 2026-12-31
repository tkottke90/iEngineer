import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, explorePath, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({
  axis: 'lap',
  filter: { validForPace: null, cars: ['player'] },
  groupBy: ['car'],
});

defineShot(import.meta.url, {
  path: explorePath(Q, '&flags=hollow'),
  viewport: 'desktop',
  now: NOW,
  api: exploreApi(Q),
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Result' })).toBeVisible();
    // Narrowed and as tall as its content, so it can be read in the docs.
    await page.getByRole('main').evaluate((el) => {
      el.style.flex = 'none';
      el.style.height = 'auto';
      el.style.overflow = 'visible';
      el.style.maxWidth = '960px';
    });
  },
  region: (page) => page.getByRole('main'),
});
