import { expect } from '@playwright/test';
import { NOW, SCOPE, streamApi, streamChannels } from './fixtures/stream';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/stream-control/broadcast',
  viewport: 'desktop',
  now: NOW,
  api: streamApi(),
  channels: streamChannels(),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByText('Back on track')).toBeVisible();
    // Narrowed, or the rows are unreadably small in the docs.
    await page.getByRole('region', { name: 'Triggers' }).evaluate((el) => {
      el.style.maxWidth = '900px';
    });
  },
  region: (page) => page.getByRole('region', { name: 'Triggers' }),
});
