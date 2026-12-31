import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({ groupBy: ['car'], window: { kind: 'lastStint' } });

defineShot(import.meta.url, {
  path: '/data-explorer/metrics/101',
  viewport: 'desktop',
  now: NOW,
  api: exploreApi(Q),
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(
      page.getByRole('table', { name: 'Field' }).getByText('Moreau').first(),
    ).toBeVisible();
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
