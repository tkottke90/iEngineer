import { expect } from '@playwright/test';
import { NOW, EDITOR, SHARED_API, CHANNELS, SCOPE } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: EDITOR,
  viewport: 'desktop',
  now: NOW,
  api: SHARED_API,
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('button', { name: 'Make a copy' })).toBeVisible();
  },
});
