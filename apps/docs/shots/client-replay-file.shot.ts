import { expect } from '@playwright/test';
import { CLIENT_IDLE, recording } from './fixtures/client.js';
import { defineShot } from './harness.js';

defineShot(import.meta.url, {
  path: '/',
  viewport: 'client',
  now: Date.parse('2026-12-14T14:32:00Z'),
  api: {},
  tauri: {
    ...CLIENT_IDLE,
    replay_pick_file: 'D:\\telemetry\\race.ibt',
    replay_inspect: recording,
  },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Replay' }).click();
    await page.getByRole('button', { name: 'Choose file…' }).click();
    await expect(page.getByRole('button', { name: 'Start replay' })).toBeVisible();
  },
  region: (page) =>
    page
      .getByRole('heading', { name: 'Replay', exact: true })
      .locator('xpath=ancestor::section[1]'),
});
