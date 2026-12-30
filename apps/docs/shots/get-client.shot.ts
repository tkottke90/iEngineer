import { expect } from '@playwright/test';
import type { ClientDownloads } from '@iracing-engineer/types';
import { CHANNELS, NOW, preferencesApi } from './fixtures/preferences';
import { defineShot } from './harness';

const DOWNLOADS: ClientDownloads = {
  version: '1.6.0',
  files: [
    { kind: 'exe', name: 'iRacing.Engineer_1.6.0_x64-setup.exe', size: 4_200_000 },
    { kind: 'msi', name: 'iRacing.Engineer_1.6.0_x64_en-US.msi', size: 5_800_000 },
  ],
};

defineShot(import.meta.url, {
  path: '/get-client',
  viewport: 'desktop',
  now: NOW,
  api: { ...preferencesApi(), '/api/v1/downloads': DOWNLOADS },
  channels: CHANNELS,
  ready: async (page) => {
    await expect(page.getByRole('list', { name: 'Windows installers' })).toBeVisible();
  },
  region: (page) => page.getByRole('region', { name: 'Get the client' }),
});
