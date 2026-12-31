import { expect } from '@playwright/test';
import { NOW, OVERLAY_API, EDITOR, CHANNELS, SCOPE } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: EDITOR,
  viewport: 'tall',
  now: NOW,
  api: OVERLAY_API,
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Settings' }),
});
