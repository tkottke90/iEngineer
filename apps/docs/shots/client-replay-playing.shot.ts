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
    get_replay_status: {
      state: 'playing',
      summary: recording,
      positionS: 754,
      durationS: recording.durationS,
      speed: 5,
      error: null,
    },
  },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Replay' }).click();
    await expect(page.getByTestId('replay-state')).toBeVisible();
  },
  region: (page) =>
    page
      .getByRole('heading', { name: 'Replay', exact: true })
      .locator('xpath=ancestor::section[1]'),
});
