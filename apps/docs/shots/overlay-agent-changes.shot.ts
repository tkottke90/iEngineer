import { expect } from '@playwright/test';
import { NOW, EDITOR, AGENT_API, CHANNELS, SCOPE } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: EDITOR,
  viewport: 'tall',
  now: NOW,
  api: AGENT_API,
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Agent changes' })).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('tab', { name: 'Files' }).evaluate((el) => {
      const plate = el.closest<HTMLElement>('.ht-plate')!;
      plate.style.flex = 'none';
    });
  },
  region: (page) =>
    page
      .getByRole('tab', { name: 'Files' })
      .locator('xpath=ancestor::div[contains(@class,"ht-plate")][1]'),
});
