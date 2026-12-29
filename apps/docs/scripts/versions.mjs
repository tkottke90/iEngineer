#!/usr/bin/env node
/**
 * Decides what a release publishes (Docs/Specs/docs-site.md, Versions).
 *
 *   node scripts/versions.mjs <tag> <dir>
 *
 * Writes the site's root files (versions.json and the redirect) into <dir>, and the decision to $GITHUB_OUTPUT.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const KEPT_MINORS = 15;

const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;

/** `tags` are the tags that hold a docs site; `released` is the one being deployed. */
export function planDeploy(tags, released) {
  const releases = tags
    .map((tag) => ({ tag, parts: RELEASE.exec(tag)?.slice(1).map(Number) }))
    .filter((release) => release.parts)
    .sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2]);
  const minorOf = ({ parts }) => `${parts[0]}.${parts[1]}`;

  const current = releases.find((release) => release.tag === released);
  if (!current) throw new Error(`${released} is not a release that holds a docs site`);

  const minors = [...new Set(releases.map(minorOf))];
  const versions = minors.slice(0, KEPT_MINORS);
  const minor = minorOf(current);
  const newestOfMinor = releases.find((release) => minorOf(release) === minor);

  return {
    latest: versions[0],
    versions,
    minor,
    publishVersioned: newestOfMinor === current && versions.includes(minor),
    publishLatest: releases[0] === current,
    remove: minors.slice(KEPT_MINORS),
  };
}

const REDIRECT = `<!doctype html>
<meta charset="utf-8" />
<title>iEngineer docs</title>
<meta http-equiv="refresh" content="0; url=/latest/" />
<a href="/latest/">iEngineer docs</a>
`;

function docsTags() {
  const tags = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' }).split('\n');
  return tags.filter(
    (tag) =>
      RELEASE.test(tag) &&
      spawnSync('git', ['cat-file', '-e', `${tag}:apps/docs/package.json`]).status === 0,
  );
}

function main([released, dir]) {
  if (!released || !dir) throw new Error('usage: versions.mjs <tag> <dir>');
  const plan = planDeploy(docsTags(), released);

  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'versions.json'),
    JSON.stringify({ latest: plan.latest, versions: plan.versions }),
  );
  writeFileSync(path.join(dir, 'index.html'), REDIRECT);

  const outputs = [
    `minor=${plan.minor}`,
    `publish_versioned=${plan.publishVersioned}`,
    `publish_latest=${plan.publishLatest}`,
    `remove=${plan.remove.join(' ')}`,
  ].join('\n');
  console.log(outputs);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${outputs}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
