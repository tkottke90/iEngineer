import { expect } from '@playwright/test';
import { AS_MEMBER, NOW, scheduleApi, scheduleChannels } from './fixtures/scheduler';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/schedule/4',
  viewport: 'desktop',
  now: NOW,
  api: scheduleApi(AS_MEMBER, {
    '/api/v1/auth/me': {
      id: 2,
      sub: 'docs-member',
      displayName: 'Alex Moreau',
      email: 'alex@example.com',
      iracingId: '100002',
      iracingName: 'Alex Moreau',
      preferences: {},
    },
  }),
  channels: scheduleChannels(AS_MEMBER),
  ready: async (page) => {
    await expect(page.getByRole('region', { name: 'Signup', exact: true })).toBeVisible();
    // The link is built from the browser's address; show one a reader would recognise, not the test server's.
    await page.getByText(/\/schedule\/join\//).evaluate((el) => {
      el.textContent = 'https://iengineer.example.com/schedule/join/8f3k2q';
    });
  },
});
