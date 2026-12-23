import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { TAGS } from './e2e/Utilities/tags';
import { MAIN_USER } from './e2e/Utilities/users';

// The test accounts' credentials and the target stack, per environment (e2e/.env.example).
const envFile = path.join(import.meta.dirname, 'e2e', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// E2E suites (e2e/AGENTS.md). Without E2E_BASE_URL, Playwright seeds and starts its own API server and Vite, on ports of
// their own (e2e/Environment/config.template.yaml), so a run never meets the dev server. With it, the suites run
// against that stack as it is, unseeded.
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5174';
const apiURL = 'http://localhost:3100';
// The Get client suite's GitHub (e2e/Environment/fake-github.ts): the API server asks it instead of the real one.
const fakeGitHubURL = 'http://127.0.0.1:3199';
// The API server's clock, which a suite can move forward (e2e/Environment/clock.mjs).
const clockPreload = path.join(import.meta.dirname, 'e2e', 'Environment', 'clock.mjs');
const screenshots = new RegExp(TAGS.screenshots);
const functional = new RegExp(TAGS.Functional);
const liveRace = new RegExp(TAGS.liveRace);
// Every suite starts signed in as the main test user, saved by the setup project.
const signedIn = { storageState: MAIN_USER.storageState };
// The sign-in and sign-out steps handle the test password and live tokens: no trace or screenshot keeps them.
const unrecorded = { trace: 'off', screenshot: 'off' } as const;
const phone = {
  ...devices['Desktop Chrome'],
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};
// The screenshot suites rewrite the images committed in Docs/screenshots/ and drive the Live race, so their projects
// exist only on `npm run e2e:screenshots`: CI and a plain run never see them.
const shooting = process.env.E2E_SCREENSHOTS === '1';

export default defineConfig({
  testDir: 'e2e',
  // Suite files are NNN-<Name>.ts, not *.spec.ts; Fixtures/ and Utilities/ are imported, never run.
  testMatch: '{UserWorkflow,Functional,Screenshots}/**/*.ts',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // A screenshot run is one at a time: both projects' Spotter suites drive the Live race. A dependency would order them
  // too, but Playwright runs a dependency in full, so `--grep` could not pick one suite.
  workers: process.env.CI || shooting ? 1 : undefined,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // Off unless a suite sets recordVideo: the runner pauses 3 s before every step whenever video is on in any mode,
    // retain-on-failure included.
    video: 'off',
  },
  projects: [
    {
      name: 'setup',
      testMatch: 'Utilities/auth.setup.ts',
      use: { ...devices['Desktop Chrome'], ...unrecorded },
      teardown: 'teardown',
    },
    {
      name: 'teardown',
      testMatch: 'Utilities/auth.teardown.ts',
      use: { ...devices['Desktop Chrome'], ...unrecorded },
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], ...signedIn },
      grepInvert: [screenshots, liveRace],
      // The Live race is driven first (live-race), as suite 002 did when it ran here: the Spotter suite reads that race
      // and shows nothing, only Stale, on a stack nothing has published to yet.
      dependencies: ['setup', 'live-race'],
    },
    // The suites that drive a Live race with the simulator, one at a time, on desktop only.
    {
      name: 'live-race',
      use: { ...devices['Desktop Chrome'], ...signedIn },
      grep: liveRace,
      grepInvert: screenshots,
      workers: 1,
      dependencies: ['setup'],
    },
    // M6: the race is run from phones (Docs/Specs/schedule-phone.md §3). Functional suites check a mechanism, not a
    // layout: they run once, on desktop, so two runs never act on the same data at once.
    {
      name: 'phone',
      use: { ...phone, ...signedIn },
      grepInvert: [screenshots, functional, liveRace],
      dependencies: ['setup', 'live-race'],
    },
    ...(shooting
      ? [
          {
            name: 'screenshots',
            use: {
              ...devices['Desktop Chrome'],
              viewport: { width: 1440, height: 900 },
              deviceScaleFactor: 2,
              ...signedIn,
            },
            grep: screenshots,
            dependencies: ['setup'],
          },
          {
            name: 'screenshots-phone',
            use: { ...phone, ...signedIn },
            grep: screenshots,
            dependencies: ['setup'],
          },
        ]
      : []),
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          name: 'API',
          // Re-creates the e2e database and Redis checkpoints, then starts the server on them. Never reused: the seed
          // must come first, because the server restores the Live race from Redis as it starts. Redis and PostgreSQL
          // must already be up.
          command: `node ../../scripts/e2e-prepare.mjs && NODE_OPTIONS="--import ${clockPreload}" npx tsx src/server.ts`,
          cwd: path.join(import.meta.dirname, '..', 'server'),
          // Answers 200 once Redis is reachable, which the live feeds need.
          url: `${apiURL}/api/health`,
          reuseExistingServer: false,
          timeout: 180_000,
          env: {
            NODE_ENV: 'development',
            CONFIG_DIR: path.join(import.meta.dirname, '.e2e-config'),
            CONFIG_WRITE_BACK: 'false',
            GITHUB_API_URL: fakeGitHubURL,
          },
        },
        {
          name: 'GitHub',
          command: 'npx tsx e2e/Environment/fake-github.ts',
          url: `${fakeGitHubURL}/health`,
          reuseExistingServer: false,
        },
        {
          name: 'UI',
          command: 'npx vite --port 5174 --strictPort',
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          // A shell with NODE_ENV=production makes Vite treat the dev server as production (AGENTS.md, Dev server).
          env: { NODE_ENV: 'development', API_URL: apiURL },
        },
      ],
});
