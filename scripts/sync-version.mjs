#!/usr/bin/env node
/**
 * One version for the whole repo (Docs/Specs/release-deployment.md §1): the root package.json is the source, and
 * this script keeps the server, the frontend and the Tauri client, with their lockfile entries, in step.
 *
 *   node scripts/sync-version.mjs           print the version and exit 1 when a file disagrees
 *   node scripts/sync-version.mjs --check   the same, explicitly (CI)
 *   node scripts/sync-version.mjs 1.2.3     set it everywhere
 *
 * packages/* are internal and keep their own versions: the server pins @iracing-engineer/types by version.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const SEMVER = /^\d+\.\d+\.\d+$/;
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const write = (file, text) => writeFileSync(path.join(root, file), text);

/** First `"version": "x"` after `anchor`, in a JSON text. */
const jsonVersion = (anchor) => new RegExp(`(${anchor}[\\s\\S]*?"version": ")([^"]+)(")`);
const cargoVersion = /(^\[package\]\s[\s\S]*?^version = ")([^"]+)(")/m;
const lockVersion = /(\[\[package\]\]\nname = "iracing-engineer"\nversion = ")([^"]+)(")/;

const WORKSPACES = [
  ['apps/server', 'iengineer-api'],
  ['apps/frontend', '@iracing-engineer/frontend'],
  ['apps/tauri-client', '@iracing-engineer/tauri-client'],
];

/** Every place the version lives: where it is, how to read it and how to write it. */
const targets = [
  ...WORKSPACES.map(([dir]) => ({
    label: `${dir}/package.json`,
    file: `${dir}/package.json`,
    pattern: jsonVersion('^\\{'),
  })),
  ...WORKSPACES.map(([dir]) => ({
    label: `package-lock.json (${dir})`,
    file: 'package-lock.json',
    pattern: jsonVersion(`"${dir}": \\{\\s*"name": "[^"]+",`),
  })),
  {
    label: 'tauri.conf.json',
    file: 'apps/tauri-client/src-tauri/tauri.conf.json',
    pattern: jsonVersion('^\\{[\\s\\S]*?"identifier": "[^"]+",'),
  },
  { label: 'Cargo.toml', file: 'apps/tauri-client/src-tauri/Cargo.toml', pattern: cargoVersion },
  { label: 'Cargo.lock', file: 'apps/tauri-client/src-tauri/Cargo.lock', pattern: lockVersion },
];

const source = JSON.parse(read('package.json')).version;
const arg = process.argv[2];

if (arg && arg !== '--check') {
  if (!SEMVER.test(arg)) {
    console.error(`"${arg}" is not MAJOR.MINOR.PATCH (prereleases are not supported)`);
    process.exit(2);
  }
  // The root: its own version line, and the lockfile's root entry, which npm writes after the name.
  write('package.json', read('package.json').replace(/"version": "[^"]*"/, `"version": "${arg}"`));
  const lock = read('package-lock.json');
  write(
    'package-lock.json',
    lock.replace(
      /(\n    "": \{\n      "name": "iracing-engineer",\n      "version": ")[^"]*(")/,
      `$1${arg}$2`,
    ),
  );
  for (const t of targets) {
    const text = read(t.file);
    if (!t.pattern.test(text)) throw new Error(`${t.label}: no version found`);
    write(t.file, text.replace(t.pattern, `$1${arg}$3`));
  }
  console.log(`Version set to ${arg}`);
  process.exit(0);
}

if (!SEMVER.test(source ?? '')) {
  console.error(`The root package.json version is "${source}"; it must be MAJOR.MINOR.PATCH`);
  process.exit(1);
}
const drift = targets
  .map((t) => ({ ...t, found: t.pattern.exec(read(t.file))?.[2] }))
  .filter((t) => t.found !== source);
for (const t of drift)
  console.error(`${t.label}: ${t.found ?? 'no version found'}, expected ${source}`);
if (drift.length) process.exit(1);
console.log(source);
