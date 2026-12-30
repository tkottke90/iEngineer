import { expect } from '@playwright/test';
import { NOW, PLANNING, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

const WAITING = {
  ...PLANNING,
  status: 'final' as const,
  link: {
    ...PLANNING.link,
    state: 'armed' as const,
    window: { from: '2026-12-26T07:00:00.000Z', to: '2026-12-26T21:00:00.000Z' },
  },
};

defineShot(import.meta.url, {
  path: '/schedule/4',
  viewport: 'desktop',
  now: NOW,
  api: scheduleApi(WAITING),
  channels: scheduleChannels(WAITING),
  ready: async (page) => {
    await expect(page.getByText(/^Waiting for your next session/)).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Session', exact: true }),
});
