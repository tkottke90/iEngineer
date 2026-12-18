/**
 * The migration gate: brings the server's database to its contract before the server starts (`npm run dev`,
 * `npm start`, `npm run db:migrate`). Design: Docs/Specs/server-migration-gate.md.
 *
 *   --advance-ref  also move the `db` ref (migrations/app/refs/db.json) to the database's contract (dev)
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { configureFromSchema, LoggerConfigSchema } from '@tkottke90/logger';
import { APP_NAME, loadServerConfig } from '../config.js';
import { connectionUrl } from '../database.js';
import { DatabaseConfigSchema } from '../types/config.js';
import { runGate } from './db-gate.utils.js';

// apps/server, from src/scripts (tsx) or dist/scripts (built): prisma.config.ts and migrations/ live there.
const serverRoot = path.resolve(import.meta.dirname, '..', '..');

function prismaCli(): string {
  const manifest = createRequire(import.meta.url).resolve('prisma/package.json');
  const { bin } = JSON.parse(readFileSync(manifest, 'utf8')) as { bin: { prisma: string } };
  return path.resolve(path.dirname(manifest), bin.prisma);
}

function runPrisma(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [prismaCli(), ...args],
      { cwd: serverRoot, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) =>
        // A non-zero exit still prints its JSON result; only a run with no output is a failure here.
        stdout ? resolve(stdout) : reject(error ?? new Error('prisma printed nothing')),
    );
  });
}

const config = loadServerConfig();
const logger = configureFromSchema(
  APP_NAME,
  config.getSection('logging', LoggerConfigSchema),
).createChildLogger('db-gate');

process.exitCode = await runGate({
  url: () => connectionUrl(config.getSection('database', DatabaseConfigSchema)),
  runPrisma,
  log: logger,
  advanceRef: process.argv.includes('--advance-ref'),
});
