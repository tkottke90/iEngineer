import { expect } from '@playwright/test';
import { NOW, CARD_API } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/o/example/broken/',
  viewport: 'desktop',
  now: NOW,
  api: CARD_API,
  ready: async (page) => {
    await page.addStyleTag({ content: 'html { background: #1b1d21 }' });
    await expect(page.getByRole('heading', { name: 'Overlay template error' })).toBeVisible();
  },
  region: (page) => page.locator('.plate'),
});
