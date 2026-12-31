import { expect } from '@playwright/test';
import { CLIENT_IDLE, config } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: { ...CLIENT_IDLE, get_config: { ...config, keep_in_tray: true }, autostart_status: true },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(
      page.getByRole('switch', { name: 'Start with Windows', checked: true }),
    ).toBeVisible();
  },
  region: (page) =>
    page
      .getByRole('heading', { name: 'Window', exact: true })
      .locator('xpath=ancestor::section[1]'),
});
