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
  api: { ...scheduleShot(14).api, ...scheduleApi(RUNNING), ...raceRecord(14) },
  channels: scheduleChannels(RUNNING),
  ready: async (page) => {
    await page.getByTitle('Correct this stop').first().click();
    await expect(page.getByRole('dialog', { name: /^Stop at/ })).toBeVisible();
  },
  region: (page) => page.getByRole('dialog', { name: /^Stop at/ }),
});
