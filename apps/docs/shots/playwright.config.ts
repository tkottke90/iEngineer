import path from 'node:path';
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.SHOTS_APP_PORT);
/** Ignored by git and by the linters. */
const BUILD = path.join(import.meta.dirname, '..', '.cache', 'dist');

if (!process.env.SHOTS_WS) {
  throw new Error('Run the shots with `npm run docs:shots`: they render in the Playwright image');
}

const browser = {
  baseURL: `http://localhost:${PORT}`,
  // The container forwards its localhost to this machine (shots/container.mjs).
  connectOptions: { wsEndpoint: process.env.SHOTS_WS!, timeout: 60_000 },
  timezoneId: 'America/New_York',
  locale: 'en-US',
  contextOptions: { reducedMotion: 'reduce' as const },
};

export default defineConfig({
  testDir: '.',
  snapshotPathTemplate: path.join(import.meta.dirname, '..', 'content/img/shots/{arg}{ext}'),
  outputDir: '../test-results',
  forbidOnly: !!process.env.CI,
  workers: 1,
  // The browser is emulated on an arm64 machine.
  timeout: 90_000,
  expect: { timeout: 30_000 },
  globalTimeout: 10 * 60_000,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]],
  projects: [
    { name: 'shots', testMatch: '*.shot.ts', use: browser },
    { name: 'zoom', testMatch: 'zoom.spec.ts', use: browser },
  ],
  // The production build: what users run, and a few files to load where the dev server sends hundreds of modules.
  // Nothing answers its API proxy; the harness answers every request in the browser. On Linux the container reaches
  // this machine over its network, so the server must listen on more than localhost.
  webServer: {
    command: `npx vite build --outDir ${BUILD} --emptyOutDir && npx vite preview --outDir ${BUILD} --port ${PORT} --strictPort --host 0.0.0.0`,
    cwd: path.join(import.meta.dirname, '../../frontend'),
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { NODE_ENV: 'production' },
  },
});
