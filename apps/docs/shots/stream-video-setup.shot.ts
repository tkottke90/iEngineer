import { expect } from '@playwright/test';
import { NOW, SCOPE, streamApi, streamChannels } from './fixtures/stream';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/stream-control/overview',
  viewport: 'desktop',
  now: NOW,
  api: streamApi(),
  channels: streamChannels(),
  scope: SCOPE,
  ready: async (page) => {
    await page.getByRole('button', { name: 'Set up a stream' }).click();
    await expect(page.getByRole('textbox', { name: 'Stream URL' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Stream', exact: true }),
});
