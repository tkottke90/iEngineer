import { expect } from '@playwright/test';
import { NOT_CONNECTED } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: {
    ...NOT_CONNECTED,
    account_status: { state: 'versionMismatch', serverVersion: '2.0.0', clientVersion: '1.6.0' },
  },
  ready: async (page) => {
    await expect(page.getByTestId('version-mismatch')).toBeVisible();
  },
});
