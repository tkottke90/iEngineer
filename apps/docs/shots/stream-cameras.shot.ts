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
    const cars = page.getByRole('region', { name: 'Cars' });
    await expect(cars.getByText('Moreau').first()).toBeVisible();
    // The column as tall as its content, so the picture has no empty tail.
    await cars.evaluate((el) => {
      el.style.flex = 'none';
      el.parentElement!.style.alignSelf = 'start';
    });
  },
  region: (page) => page.getByRole('region', { name: 'Cars' }).locator('..'),
});
