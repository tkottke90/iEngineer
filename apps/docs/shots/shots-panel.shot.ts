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
    await page.getByRole('button', { name: 'Pit stop' }).click();
    await expect(page.getByRole('button', { name: 'Take' })).toBeEnabled();
  },
  region: (page) => page.getByRole('region', { name: 'Shots' }),
});
