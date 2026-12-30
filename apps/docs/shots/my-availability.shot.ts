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
      .getByRole('region', { name: 'My availability & preferences', exact: true })
      .getByRole('button', { name: 'Edit' })
      .click();
    await expect(page.getByRole('dialog', { name: 'My availability & preferences' })).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('dialog', { name: 'My availability & preferences' }).evaluate((el) => {
      el.style.bottom = 'auto';
    });
  },
  region: (page) => page.getByRole('dialog', { name: 'My availability & preferences' }),
});
