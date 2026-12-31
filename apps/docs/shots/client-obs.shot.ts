import { expect } from '@playwright/test';
import { CLIENT_IDLE, config } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: {
    ...CLIENT_IDLE,
    get_config: { ...config, obs_enabled: true },
    obs_status: {
      status: 'connected',
      currentScene: 'Race',
      hasPassword: true,
      serverOutdated: false,
    },
  },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('obs-status').getByText('Connected · Race')).toBeVisible();
  },
  region: (page) =>
    page.getByRole('heading', { name: 'OBS', exact: true }).locator('xpath=ancestor::section[1]'),
});
