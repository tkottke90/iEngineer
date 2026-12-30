import { expect } from '@playwright/test';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { forecast } from '../../frontend/src/testing/schedules';
import { NOW, PLANNING, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

const LINKED = {
  ...PLANNING,
  status: 'final' as const,
  link: {
    state: 'linked' as const,
    sessionBase: '9002',
    carIdx: 7,
    car: { number: '7', team: 'Hayes Racing' },
    session: { key: '9002:0', track: 'Circuit de Spa-Francorchamps', type: 'Race', running: true },
    window: null,
  },
};

defineShot(import.meta.url, {
  path: '/schedule/4',
  viewport: 'desktop',
  now: NOW,
  api: scheduleApi(LINKED, {
    '/api/v1/schedules/4/actuals': NO_ACTUALS,
    '/api/v1/schedules/4/forecast': forecast(),
  }),
  channels: scheduleChannels(LINKED),
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Session', exact: true })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Session', exact: true }),
});
