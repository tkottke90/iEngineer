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
    await page.getByRole('button', { name: 'Battle ahead' }).click();
    await page.getByRole('button', { name: 'Save as…' }).click();
    await page.getByRole('textbox', { name: 'Shot name' }).fill('Battle behind');
  },
  region: (page) => page.getByRole('region', { name: 'Shots' }),
});
