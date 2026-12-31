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
    await page.getByRole('button', { name: 'Edit Repairs' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  region: (page) => page.getByRole('dialog'),
});
