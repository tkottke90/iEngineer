#!/usr/bin/env node
/**
 * Takes the documentation screenshots (Docs/Specs/docs-screenshots.md). The browser runs in the pinned Playwright
 * image so that a Mac and CI render the same pixels; the test runner and Vite stay on the host.
 *
 *   node shots/run.mjs [--check] [playwright test arguments]
 *
 * Rewrites only the images that changed; with --check it rewrites nothing and fails on a difference.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';

/** The web app's and the desktop client's ports, here and (forwarded) in the container. */
const APP_PORT = 5175;
const CLIENT_PORT = 5176;
const docs = path.resolve(import.meta.dirname, '..');
// The image and the server in it must be the runner's version, so there is one place to change it.
const version = JSON.parse(readFileSync(path.join(docs, 'package.json'), 'utf8')).devDependencies[
  '@playwright/test'
];
const image = `mcr.microsoft.com/playwright:v${version}-noble`;
// The image holds the browsers but not the server. The repo's own copy is mounted, so nothing is downloaded on a run.
const require = createRequire(import.meta.url);
const core = path.dirname(require.resolve('playwright-core/package.json'));
const installed = require('playwright-core/package.json').version;
if (installed !== version) {
  throw new Error(`playwright-core ${installed} is installed, but the shots need ${version}`);
}

const args = process.argv.slice(2);
const check = args.includes('--check');
const rest = args.filter((arg) => arg !== '--check');

const docker = (...argv) => execFileSync('docker', argv, { encoding: 'utf8' }).trim();
const logs = (id) => {
  const result = spawnSync('docker', ['logs', id], { encoding: 'utf8' });
  return `${result.stdout}${result.stderr}`;
};

const container = docker(
  'run',
  '--detach',
  '--init',
  '--platform',
  'linux/amd64',
  // A free port on the host, this machine only.
  '--publish',
  '127.0.0.1::3333',
  '--volume',
  `${core}:/playwright-core:ro`,
  '--volume',
  `${path.join(import.meta.dirname, 'container.mjs')}:/container.mjs:ro`,
  // Built in on Docker Desktop; Linux, so CI, needs it named.
  '--add-host',
  'host.docker.internal:host-gateway',
  '--env',
  `SHOTS_APP_PORTS=${APP_PORT},${CLIENT_PORT}`,
  image,
  'node',
  '/container.mjs',
);

let status = 1;
const stop = () => spawnSync('docker', ['rm', '--force', container]);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stop();
    process.exit(130);
  });
}
try {
  for (let waited = 0; !logs(container).includes('Listening on'); waited += 1) {
    if (waited > 180) throw new Error(`The browser server did not start:\n${logs(container)}`);
    await sleep(1000);
  }
  const port = docker('port', container, '3333/tcp').split('\n')[0].split(':').pop();
  status = spawnSync(
    'npx',
    [
      'playwright',
      'test',
      '--config',
      'shots/playwright.config.ts',
      `--update-snapshots=${check ? 'none' : 'changed'}`,
      ...rest,
    ],
    {
      cwd: docs,
      stdio: 'inherit',
      env: {
        ...process.env,
        SHOTS_WS: `ws://127.0.0.1:${port}/`,
        SHOTS_APP_PORT: String(APP_PORT),
        SHOTS_CLIENT_PORT: String(CLIENT_PORT),
      },
    },
  ).status;
} finally {
  stop();
}
process.exit(status ?? 1);
