import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEPT_MINORS, planDeploy } from '../scripts/versions.mjs';

const minors = (count) => Array.from({ length: count }, (_, i) => `v1.${i}.0`);

test('the first docs release publishes both copies', () => {
  assert.deepEqual(planDeploy(['v1.7.0'], 'v1.7.0'), {
    latest: '1.7',
    versions: ['1.7'],
    minor: '1.7',
    publishVersioned: true,
    publishLatest: true,
    remove: [],
  });
});

test('versions are ordered as numbers, newest first, one per minor', () => {
  const plan = planDeploy(['v1.9.0', 'v1.10.0', 'v1.10.1', 'v2.0.0'], 'v2.0.0');
  assert.deepEqual(plan.versions, ['2.0', '1.10', '1.9']);
  assert.equal(plan.latest, '2.0');
});

test('dry-run and test tags are ignored', () => {
  const plan = planDeploy(['v1.7.0', 'v1.8.0-dry-run-1', 'v1.8.0-test-1'], 'v1.7.0');
  assert.deepEqual(plan.versions, ['1.7']);
});

test('a patch on an old minor updates that copy but not latest', () => {
  const plan = planDeploy(['v1.7.0', 'v1.8.0', 'v1.7.1'], 'v1.7.1');
  assert.equal(plan.publishVersioned, true);
  assert.equal(plan.publishLatest, false);
  assert.equal(plan.latest, '1.8');
});

test('re-running an older patch publishes nothing over a newer one', () => {
  const plan = planDeploy(['v1.7.0', 'v1.7.1'], 'v1.7.0');
  assert.equal(plan.publishVersioned, false);
  assert.equal(plan.publishLatest, false);
});

test('the oldest minor is removed once there are more than the limit', () => {
  assert.equal(KEPT_MINORS, 15);
  const tags = minors(16);
  const plan = planDeploy(tags, 'v1.15.0');
  assert.equal(plan.versions.length, 15);
  assert.deepEqual(plan.remove, ['1.0']);
});

test('a release outside the kept minors publishes no copy', () => {
  const plan = planDeploy(minors(16), 'v1.0.0');
  assert.equal(plan.publishVersioned, false);
  assert.equal(plan.publishLatest, false);
});

test('a tag that is not a docs release is refused', () => {
  assert.throws(() => planDeploy(['v1.7.0'], 'v1.8.0'), /v1\.8\.0/);
});
