import { expect } from '@playwright/test';
import { NOW, OVERLAY_API, EDITOR, CONFLICT_API, CHANNELS, SCOPE } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: EDITOR,
  viewport: 'desktop',
  now: NOW,
  api: CONFLICT_API,
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(
      page.getByRole('region', { name: 'Editor' }).getByText('standings').first(),
    ).toBeVisible();
    await page.getByRole('region', { name: 'Editor' }).getByText('standings').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' ');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Changed elsewhere' })).toBeVisible();
  },
  region: (page) => page.getByRole('dialog'),
});
