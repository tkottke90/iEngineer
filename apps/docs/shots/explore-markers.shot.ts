import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, explorePath, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({
  axis: 'lap',
  filter: { validForPace: true, cars: ['player'] },
  groupBy: ['driver'],
  reference: { aggregation: 'avg' },
  markers: ['drivers'],
});

defineShot(import.meta.url, {
  path: explorePath(Q),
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
