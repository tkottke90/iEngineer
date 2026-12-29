import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOutdated, targetUrl, versionHome } from '../src/version-switch.mjs';

test('switching keeps the reader on the same page', () => {
  assert.equal(
    targetUrl('/latest/docs/getting-started/', '/latest/', '1.7', '1.8'),
    '/v/1.7/docs/getting-started/',
  );
});

test('choosing the latest version goes to /latest/', () => {
  assert.equal(targetUrl('/v/1.7/docs/', '/v/1.7/', '1.8', '1.8'), '/latest/docs/');
});

test('a path outside the prefix goes to the chosen version home', () => {
  assert.equal(targetUrl('/elsewhere/', '/latest/', '1.7', '1.8'), '/v/1.7/');
});

test('a version home', () => {
  assert.equal(versionHome('1.8', '1.8'), '/latest/');
  assert.equal(versionHome('1.7', '1.8'), '/v/1.7/');
});

test('only an older version is outdated, compared as numbers', () => {
  assert.equal(isOutdated('1.9', '1.10'), true);
  assert.equal(isOutdated('1.10', '1.10'), false);
  assert.equal(isOutdated('1.11', '1.10'), false);
  assert.equal(isOutdated('1.10', '2.0'), true);
});
