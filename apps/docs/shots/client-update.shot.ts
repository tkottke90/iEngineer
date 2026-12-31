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
      version: '1.7.0',
      notes: null,
      serverVersion: '1.6.0',
      majorDiffersFromServer: false,
    },
  },
  ready: async (page) => {
    await expect(page.getByRole('button', { name: 'Upgrade to 1.7.0' })).toBeVisible();
  },
  region: (page) => page.locator('div[data-tauri-drag-region]').first(),
});
