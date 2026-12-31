import { expect } from '@playwright/test';
import { CLIENT_DRIVING } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: {
    ...CLIENT_DRIVING,
    get_watchlist: [],
    list_telemetry_fields: [],
    get_focused_car_data: null,
  },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('tab', { name: 'Debug' }).click();
    await expect(page.getByRole('heading', { name: 'Session Info' })).toBeVisible();
    await expect(page.getByText('70000001:2')).toBeVisible();
  },
});
