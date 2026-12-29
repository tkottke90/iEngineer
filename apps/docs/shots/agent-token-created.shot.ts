import { expect } from '@playwright/test';
import { CHANNELS, CREATED, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/agents',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...preferencesApi(),
    '/api/v1/agent-tokens': { tokens: [] },
    'POST /api/v1/agent-tokens': CREATED,
  },
  channels: CHANNELS,
  ready: async (page) => {
    await page.getByLabel('Token name').fill('Claude on my laptop');
    await page.getByRole('button', { name: 'Make token' }).click();
    await expect(page.getByText('Copy this token now. It is not shown again.')).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'New token', exact: true }),
});
