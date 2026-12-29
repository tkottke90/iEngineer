import { expect } from '@playwright/test';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/agents',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...preferencesApi(),
    '/api/v1/agent-tokens': { tokens: [] },
  },
  channels: CHANNELS,
  ready: async (page) => {
    await page.getByLabel('Token name').fill('Claude on my laptop');
    await page.getByRole('checkbox', { name: /^Change your overlays/ }).check();
    await page.getByRole('checkbox', { name: /^Read your live session/ }).check();
    await expect(page.getByRole('note')).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'New token', exact: true }),
});
