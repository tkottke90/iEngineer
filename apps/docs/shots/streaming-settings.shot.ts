import { expect } from '@playwright/test';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

defineShot(import.meta.url, {
  path: '/preferences/streaming',
  viewport: 'desktop',
  now: NOW,
  api: preferencesApi(
    {},
    { streaming: { enabled: true, url: 'https://stream.example.com/live/team.m3u8' } },
  ),
  channels: CHANNELS,
  storage: { 'iengineer.camera.stream-url': 'https://stream.example.com/live/spotter.m3u8' },
  ready: async (page) => {
    await expect(page.getByText('This browser uses its own:')).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Streaming features' }).locator('..'),
});
