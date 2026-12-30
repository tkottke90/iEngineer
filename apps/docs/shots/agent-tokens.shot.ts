import { expect } from '@playwright/test';
import { CHANNELS, NOW, preferencesApi, TOKEN } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/agents',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...preferencesApi(),
    '/api/v1/agent-tokens': { tokens: [TOKEN] },
  },
  channels: CHANNELS,
  ready: async (page) => {
    await expect(page.getByRole('button', { name: 'Revoke Claude on my laptop' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Agent tokens', exact: true }),
});
