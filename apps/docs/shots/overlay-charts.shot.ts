import { expect } from '@playwright/test';
import { NOW, CHART_API } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/o/example/charts/',
  viewport: 'desktop',
  now: NOW,
  api: CHART_API,
  ready: async (page) => {
    await page.addStyleTag({ content: 'html { background: #1b1d21 }' });
    await expect
      .poll(() =>
        page.evaluate(() => [...document.images].filter((i) => i.naturalWidth > 0).length),
      )
      .toBe(3);
  },
  region: (page) => page.locator('body'),
});
