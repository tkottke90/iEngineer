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
    get_publisher_status: {
      state: 'backoff',
      redisTarget: 'iengineer.example.com:6379 as client-8f3c2a10',
      lastError: 'Connection refused',
      attempt: 4,
      sinceMs: 0,
    },
    get_debug_snapshot: {
      sessionActive: true,
      sessionId: '70000001:2',
      fuelRemaining: 63.4,
      currentLap: 12,
      trackPosition: 0.41,
      lapTimeDelta: 0.284,
      redisStreamLagMs: null,
      redisConnected: false,
    },
  },
  ready: async (page) => {
    await expect(page.getByText('Retrying (attempt 4)')).toBeVisible();
    await expect(page.getByText('Last Redis error: Connection refused')).toBeVisible();
  },
  region: (page) =>
    page
      .getByRole('heading', { name: 'Connection', exact: true })
      .locator('xpath=ancestor::section[1]'),
});
