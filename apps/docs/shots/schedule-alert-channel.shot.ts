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
    await page
      .getByRole('region', { name: 'Setup', exact: true })
      .getByRole('button', { name: /edit/i })
      .first()
      .click();
    const picker = page.getByRole('group', { name: 'Alert channel' });
    await picker.scrollIntoViewIfNeeded();
    await expect(picker.getByLabel('Discord channel')).toBeVisible();
  },
  region: (page) => page.getByRole('group', { name: 'Alert channel' }),
});
