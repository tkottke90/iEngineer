import { expect } from '@playwright/test';
import { NOT_CONNECTED, config } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: {
    ...NOT_CONNECTED,
    account_status: { state: 'signedOut', message: null },
    get_config: { ...config, camera_control_enabled: false },
  },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  },
  region: (page) =>
    page
      .getByRole('heading', { name: 'Account', exact: true })
      .locator('xpath=ancestor::section[1]'),
});
