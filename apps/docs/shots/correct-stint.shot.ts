import { expect } from '@playwright/test';
import { scheduleShot } from './fixtures/schedule-live';
import { NOW, RUNNING, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

const raceRecord = (late: number) => {
  const { api } = scheduleShot(late);
  return {
    '/api/v1/schedules/4/actuals': api['/api/v1/schedules/4/actuals'],
    '/api/v1/schedules/4/forecast': api['/api/v1/schedules/4/forecast'],
  };
};

defineShot(import.meta.url, {
  path: '/schedule/4',
  viewport: 'tall',
  now: NOW,
  api: { ...scheduleShot(0).api, ...scheduleApi(RUNNING), ...raceRecord(0) },
  channels: scheduleChannels(RUNNING),
  ready: async (page) => {
    await page.getByRole('button', { name: 'Correct', exact: true }).first().click();
    await expect(page.getByRole('dialog', { name: /^Correct slot/ })).toBeVisible();
    // As tall as its content, so the picture has no empty tail.
    await page.getByRole('dialog', { name: /^Correct slot/ }).evaluate((el) => {
      el.style.bottom = 'auto';
      el.style.maxHeight = 'none';
    });
  },
  region: (page) => page.getByRole('dialog', { name: /^Correct slot/ }),
});
