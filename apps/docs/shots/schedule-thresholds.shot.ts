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
    await expect(page.getByRole('dialog', { name: 'Setup' })).toBeVisible();
    // The channel picker loads after the drawer opens and would move what is pictured.
    await expect(page.getByLabel('Discord channel')).toBeVisible();
    await page
      .getByRole('dialog', { name: 'Setup' })
      .getByText('Off-plan threshold')
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
  },
  region: (page) => page.getByRole('dialog', { name: 'Setup' }),
});
