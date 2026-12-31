import { expect } from '@playwright/test';
import { CHANNELS, NOW, SCOPE, exploreApi, query } from './fixtures/explore';
import { defineShot } from './harness';

const Q = query({});

defineShot(import.meta.url, {
  path: '/data-explorer/metrics',
  viewport: 'desktop',
  now: NOW,
  api: exploreApi(Q),
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('row', { name: 'Clean stint pace' })).toBeVisible();
  },
  region: (page) => page.getByRole('main'),
});
