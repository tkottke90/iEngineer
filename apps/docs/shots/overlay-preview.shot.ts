import { expect } from '@playwright/test';
import { NOW, OVERLAY_API, EDITOR, CHANNELS, SCOPE } from './fixtures/overlays';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: EDITOR,
  viewport: 'desktop',
  now: NOW,
  api: OVERLAY_API,
  channels: CHANNELS,
  scope: SCOPE,
  ready: async (page) => {
    await expect(
      page.getByRole('region', { name: 'Editor' }).getByText('standings').first(),
    ).toBeVisible();
    await page.getByRole('button', { name: /^Preview/ }).click();
    await page.getByRole('button', { name: 'Sample' }).click();
    await expect(
      page.frameLocator('iframe[title="Overlay preview"]').getByText('Last lap'),
    ).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Editor' }),
});
