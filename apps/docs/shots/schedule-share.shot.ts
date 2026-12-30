import { expect } from '@playwright/test';
import { NOW, PLANNING, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/schedule/4',
  viewport: 'desktop',
  now: NOW,
  api: scheduleApi(PLANNING),
  channels: scheduleChannels(PLANNING),
  ready: async (page) => {
    await expect(
      page.getByRole('region', { name: 'Share with the team', exact: true }),
    ).toBeVisible();
    // The link is built from the browser's address; show one a reader would recognise, not the test server's.
    await page.getByText(/\/schedule\/join\//).evaluate((el) => {
      el.textContent = 'https://iengineer.example.com/schedule/join/8f3k2q';
    });
  },
  region: (page) => page.getByRole('region', { name: 'Share with the team', exact: true }),
});
