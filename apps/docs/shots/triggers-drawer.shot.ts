import { expect } from '@playwright/test';
import { NOW, SCOPE, streamApi, streamChannels } from './fixtures/stream';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/stream-control/overview',
  viewport: 'desktop',
  now: NOW,
  api: streamApi(),
  channels: streamChannels(),
  scope: SCOPE,
  ready: async (page) => {
    await page.getByRole('button', { name: /Triggers/ }).click();
    await expect(
      page.getByRole('dialog', { name: 'Triggers' }).getByText('Back on track'),
    ).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('dialog', { name: 'Triggers' }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.alignSelf = 'start';
      el.style.flex = 'none';
    });
  },
  region: (page) => page.getByRole('dialog', { name: 'Triggers' }),
});
