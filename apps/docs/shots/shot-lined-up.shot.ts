import { expect } from '@playwright/test';
import { NOW, SCOPE, SHOTS_LINED_UP, streamApi, streamChannels } from './fixtures/stream';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/stream-control/overview',
  viewport: 'desktop',
  now: NOW,
  api: streamApi(),
  channels: streamChannels(SHOTS_LINED_UP),
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByTestId('lined-up')).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Shots' }),
});
