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
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';

const docs = path.resolve(import.meta.dirname, '..');
// The image and the server in it must be the runner's version, so there is one place to change it.
const version = JSON.parse(readFileSync(path.join(docs, 'package.json'), 'utf8')).devDependencies[
  '@playwright/test'
];
const image = `mcr.microsoft.com/playwright:v${version}-noble`;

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
  image,
  '/bin/sh',
  '-c',
  `npx -y playwright@${version} run-server --port 3333 --host 0.0.0.0`,
);

let status = 1;
const stop = () => spawnSync('docker', ['rm', '--force', container]);
process.on('SIGINT', () => {
  stop();
  process.exit(130);
});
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
    { cwd: docs, stdio: 'inherit', env: { ...process.env, SHOTS_WS: `ws://127.0.0.1:${port}/` } },
  ).status;
} finally {
  stop();
}
process.exit(status ?? 1);
