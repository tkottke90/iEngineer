import { expect } from '@playwright/test';
import { NOW, OVERLAY_API, CHANNELS, SCOPE } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/stream-control/overlays',
  viewport: 'desktop',
  now: NOW,
  api: OVERLAY_API,
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByText('Lap charts').first()).toBeVisible();
    // Narrowed and only as tall as its cards, so they can be read in the docs.
    await page.getByRole('main').evaluate((el) => {
      el.style.flex = 'none';
      el.style.height = 'auto';
      el.style.maxWidth = '900px';
    });
  },
  region: (page) => page.getByRole('main'),
});
