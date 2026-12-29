import { expect } from '@playwright/test';
import { APP_SHELL } from './fixtures/app';
import { DASHBOARD, EVENTS, FUEL_SETTINGS, NOW, RACE, SESSION_KEY } from './fixtures/race';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/race-control?view=spotter',
  viewport: 'desktop',
  now: NOW,
  api: {
    ...APP_SHELL,
    // Polled while the socket connects.
    '/api/v1/dashboard': DASHBOARD,
    '/api/v1/race-state': RACE,
    '/api/v1/fuel-settings/current': FUEL_SETTINGS,
  },
  channels: {
    dashboard: DASHBOARD,
    race: RACE,
    events: { sessionId: SESSION_KEY, events: EVENTS },
  },
  scope: {
    scope: { sessionKey: SESSION_KEY, carIdx: 7, isAdmin: false },
    schedules: [],
    scheduleId: null,
  },
  ready: async (page) => {
    await expect(page.getByText('Moreau').first()).toBeVisible();
  },
});
