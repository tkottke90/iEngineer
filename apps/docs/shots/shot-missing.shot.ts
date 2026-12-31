import { expect } from '@playwright/test';
import { NOW, SCOPE, SHOTS_MISSING, streamApi, streamChannels } from './fixtures/stream';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/stream-control/overview',
  viewport: 'desktop',
  now: NOW,
  api: streamApi(),
  channels: streamChannels(SHOTS_MISSING),
  scope: SCOPE,
  ready: async (page) => {
    await page.getByRole('button', { name: /Podium/ }).click();
    await expect(page.getByRole('button', { name: /Podium/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  },
  region: (page) => page.getByRole('region', { name: 'Shots' }),
});
