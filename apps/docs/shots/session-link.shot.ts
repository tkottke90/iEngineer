import { expect } from '@playwright/test';
import { NOW, PLANNING, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/schedule/4',
  viewport: 'desktop',
  now: NOW,
  api: scheduleApi(PLANNING, {
    '/api/v1/schedules/4/link/sessions': [
      {
        sessionBase: '9002',
        key: '9002:0',
        track: 'Circuit de Spa-Francorchamps',
        type: 'Practice',
        startedAt: '2026-12-14T17:40:00.000Z',
      },
    ],
  }),
  channels: scheduleChannels(PLANNING),
  ready: async (page) => {
    await page
      .getByRole('region', { name: 'Session', exact: true })
      .getByRole('button', { name: 'Link' })
      .click();
    await expect(
      page.getByRole('button', { name: 'Link to the next session I join on race day' }),
    ).toBeVisible();
    await expect(page.getByText('Practice').first()).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('dialog', { name: 'Link a session' }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.maxHeight = 'none';
    });
  },
  region: (page) => page.getByRole('dialog', { name: 'Link a session' }),
});
