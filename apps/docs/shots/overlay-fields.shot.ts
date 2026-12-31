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
    await expect(
      page.getByRole('region', { name: 'Editor' }).getByText('standings').first(),
    ).toBeVisible();
    await page.getByRole('tab', { name: 'Fields' }).click();
    await page.getByRole('tabpanel').getByRole('button', { name: 'player' }).click();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('tab', { name: 'Files' }).evaluate((el) => {
      const plate = el.closest<HTMLElement>('.ht-plate')!;
      plate.style.flex = 'none';
      // The list scrolls on beyond this, as it does in the app.
      plate.style.height = '620px';
      plate.style.overflow = 'hidden';
    });
  },
  region: (page) =>
    page
      .getByRole('tab', { name: 'Files' })
      .locator('xpath=ancestor::div[contains(@class,"ht-plate")][1]'),
});
