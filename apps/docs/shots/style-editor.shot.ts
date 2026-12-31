import { expect } from '@playwright/test';
import { NOW, OVERLAY_API, STYLE_EDITOR, CHANNELS, SCOPE } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: STYLE_EDITOR,
  viewport: 'desktop',
  now: NOW,
  api: OVERLAY_API,
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByText('--accent').first()).toBeVisible();
  },
});
