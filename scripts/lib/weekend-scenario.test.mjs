import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEEKEND } from './weekend-scenario.mjs';

test('runs Practice, Qualify and Race', () => {
  assert.deepEqual(
    WEEKEND.map((s) => s.sessionType),
    ['Practice', 'Open Qualify', 'Race'],
  );
});

test('never sends the green or a start bit', () => {
  const greenOrStart = 0x4 | 0x20000000 | 0x40000000 | 0x80000000;
  for (const s of WEEKEND) for (const x of s.steps) assert.equal(x.flags & greenOrStart, 0);
});
