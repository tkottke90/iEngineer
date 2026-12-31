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
    await page
      .getByRole('listitem', { name: 'Timing tower' })
      .getByRole('button', { name: 'Share' })
      .click();
    await expect(page.getByRole('dialog').getByText('Priya Natarajan')).toBeVisible();
  },
  region: (page) => page.getByRole('dialog'),
});
