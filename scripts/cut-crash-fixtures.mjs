#!/usr/bin/env node
/**
 * Cuts the committed fixtures in fixtures/crash-telemetry/ from the local recordings in runs/
 * (fixtures/crash-telemetry/manifest.json): each window, keeping only the fields the server decodes,
 * thinned where nothing changes, with its labels read back from the cut.
 *
 * Usage:
 *   node scripts/cut-crash-fixtures.mjs [name ...]     all of them, or the named ones
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'fixtures/crash-telemetry';
const { fixtures } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const only = new Set(process.argv.slice(2));
mkdirSync('runs/.fixture-reports', { recursive: true });

for (const f of fixtures) {
  if (only.size && !only.has(f.name)) continue;
  const out = join(dir, `${f.name}.jsonl`);
  const res = spawnSync(
    process.execPath,
    [
      '--max-old-space-size=8192',
      'scripts/scenario-report.mjs',
      f.recording,
      '--out',
      join('runs/.fixture-reports', f.name),
      '--fixture-out',
      out,
      '--around',
      String(f.fromS),
      '--before',
      '0',
      '--after',
      String(f.toS - f.fromS),
      '--keep-fields',
      '--thin',
      '--anonymise',
      '--labels-out',
      join(dir, `${f.name}.labels.json`),
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  if (res.status !== 0) {
    console.error(`cut-crash-fixtures: ${f.name} failed`);
    process.exit(1);
  }
  console.log(`${f.name}: ${(statSync(out).size / 1024).toFixed(0)} KB`);
}
