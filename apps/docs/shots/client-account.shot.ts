import { expect } from '@playwright/test';
import { CLIENT_IDLE } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: CLIENT_IDLE,
  ready: async (page) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByText('Signed in as Jordan Hayes')).toBeVisible();
    await expect(page.getByText('● Connected')).toBeVisible();
  },
  region: (page) =>
    page
      .getByRole('heading', { name: 'Account', exact: true })
      .locator('xpath=ancestor::section[1]'),
});
