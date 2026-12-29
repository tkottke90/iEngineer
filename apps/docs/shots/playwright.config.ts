import path from 'node:path';
import { defineConfig } from '@playwright/test';

const PORT = 5175;

if (!process.env.SHOTS_WS) {
  throw new Error('Run the shots with `npm run docs:shots`: they render in the Playwright image');
}

export default defineConfig({
  testDir: '.',
  snapshotPathTemplate: path.join(import.meta.dirname, '..', 'content/img/shots/{arg}{ext}'),
  outputDir: '../test-results',
  forbidOnly: !!process.env.CI,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]],
  projects: [
    {
      name: 'shots',
      testMatch: '*.shot.ts',
      use: {
        baseURL: `http://localhost:${PORT}`,
        // The container's browser reaches this machine's localhost through the connection.
        connectOptions: { wsEndpoint: process.env.SHOTS_WS, exposeNetwork: '<loopback>' },
        timezoneId: 'America/New_York',
        locale: 'en-US',
        contextOptions: { reducedMotion: 'reduce' },
      },
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    cwd: path.join(import.meta.dirname, '../../frontend'),
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    // Nothing listens on the API port: every request is answered by the harness, and Vite's sign-in gate, which
    // asks the server itself, serves the page when it gets no answer.
    env: { NODE_ENV: 'development', API_URL: 'http://127.0.0.1:9' },
  },
});
