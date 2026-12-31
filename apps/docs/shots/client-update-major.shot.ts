import { expect } from '@playwright/test';
import { CLIENT_IDLE } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: {
    ...CLIENT_IDLE,
    update_status: {
      state: 'available',
      version: '2.0.0',
      notes: null,
      serverVersion: '1.6.0',
      majorDiffersFromServer: true,
    },
  },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Upgrade to 2.0.0' }).click();
    await expect(page.getByTestId('update-major-warning')).toBeVisible();
  },
});
