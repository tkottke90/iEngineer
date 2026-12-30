import { expect } from '@playwright/test';
import { CLIENT_DRIVING } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: CLIENT_DRIVING,
  ready: async (page) => {
    await expect(page.getByText('Signed in as Jordan Hayes')).toBeVisible();
    await expect(page.getByTestId('live-session')).toBeVisible();
    await expect(page.getByText('v1.6.0')).toBeVisible();
  },
});
