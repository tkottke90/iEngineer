import { expect } from '@playwright/test';
import { samples } from '../../frontend/src/dashboard/samples';
import { APP_SHELL } from './fixtures/app';
import { NOW, SCHEDULE } from './fixtures/schedule';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: `/schedule/${SCHEDULE.id}`,
  viewport: 'desktop',
  now: NOW,
  api: {
    ...APP_SHELL,
    [`/api/v1/schedules/${SCHEDULE.id}`]: SCHEDULE,
    [`/api/v1/schedules/${SCHEDULE.id}/changes`]: { groups: [], next: null },
    // Only the signup list is pictured, so the alert status is left quiet.
    [`/api/v1/schedules/${SCHEDULE.id}/alerts`]: {
      channel: null,
      off: 'completed',
      postError: null,
      unlinked: [],
      alerts: [],
      buttons: 'ok',
    },
    // The page header's status, with no race running.
    '/api/v1/dashboard': samples.none,
  },
  channels: {
    dashboard: samples.none,
    schedule: { id: SCHEDULE.id, lastGroupId: SCHEDULE.lastGroupId },
  },
  ready: async (page) => {
    await expect(
      page.getByRole('group', { name: 'Driver, slot 5' }).getByRole('button', {
        name: 'Jordan Hayes',
      }),
    ).toHaveAttribute('aria-pressed', 'true');
  },
  region: (page) => page.getByRole('region', { name: 'Signup' }),
});
