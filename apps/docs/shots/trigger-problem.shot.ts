import { expect } from '@playwright/test';
import { NOW, SCOPE, TRIGGERS_PROBLEM, streamApi, streamChannels } from './fixtures/stream';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/stream-control/broadcast',
  viewport: 'desktop',
  now: NOW,
  api: streamApi(),
  channels: streamChannels(undefined, TRIGGERS_PROBLEM),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByText('Its shot was deleted')).toBeVisible();
    // Narrowed, or the rows are unreadably small in the docs.
    await page.getByRole('region', { name: 'Triggers' }).evaluate((el) => {
      el.style.maxWidth = '900px';
    });
  },
  region: (page) => page.getByRole('region', { name: 'Triggers' }),
});
