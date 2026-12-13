// Ported from apps/hub-server/tests/unit/persistence/queue.test.ts; the multiInsert case lives in
// src/utils/pg-writer.utils.test.ts.
import { expect } from 'chai';
import { PersistenceQueue, isDataError } from './persistence-queue.js';
import { isBoundary } from '../types/persist-records.js';
import type { PersistRecord } from '../types/persist-records.js';
import { TestTypes } from '../../test/helpers/test-types.js';

const sample = (ts: number): PersistRecord => ({
  kind: 'sample',
  sample: {
    sessionKey: 'k',
    driverId: null,
    ts,
    sessionTime: null,
    lap: null,
    lapDistPct: null,
    speed: null,
    gear: null,
    rpm: null,
    throttle: null,
    brake: null,
    fuelLevel: null,
    onPitRoad: null,
  },
});
const start = (key: string): PersistRecord => ({
  kind: 'session_start',
  sessionKey: key,
  startedAt: 1,
  subSessionId: null,
  sessionId: null,
  sessionNum: 0,
  trackName: null,
  carName: null,
  sessionType: null,
});

describe('isBoundary', () => {
  it(`should treat per-car samples like player samples: droppable, not boundary ${TestTypes.UNIT}`, () => {
    const base = { sessionKey: 'k', carIdx: 1, driverId: null } as const;
    expect(isBoundary({ kind: 'car_sample', sample: {} as never })).to.equal(false);
    expect(isBoundary({ kind: 'sample', sample: {} as never })).to.equal(false);
    expect(isBoundary({ kind: 'stint', ...base } as never)).to.equal(true);
    expect(isBoundary({ kind: 'occupancy', ...base } as never)).to.equal(true);
    expect(isBoundary({ kind: 'incident', ...base } as never)).to.equal(true);
  });
});

describe('PersistenceQueue', () => {
  it(`should write boundary records before samples ${TestTypes.UNIT}`, async () => {
    const batches: PersistRecord[][] = [];
    const q = new PersistenceQueue(async (b) => void batches.push(b));
    q.enqueue(sample(1));
    q.enqueue(start('k'));
    await q.flush();
    expect(batches[0].map((r) => r.kind)).to.deep.equal(['session_start', 'sample']);
    expect(q.stats()).to.include({ queued: 0, written: 2, dropped: 0, healthy: true });
  });

  it(`should never block on enqueue and drop the oldest samples when full ${TestTypes.UNIT}`, () => {
    const q = new PersistenceQueue(async () => {}, { maxSamples: 3 });
    for (let i = 0; i < 5; i++) q.enqueue(sample(i));
    q.enqueue(start('k'));
    const s = q.stats();
    expect(s.queuedSamples).to.equal(3);
    expect(s.queuedBoundary).to.equal(1);
    expect(s.dropped).to.equal(2);
  });

  it(`should requeue on an outage, report it, and drain once the database is back ${TestTypes.UNIT}`, async () => {
    let down = true;
    const written: PersistRecord[] = [];
    const q = new PersistenceQueue(async (b) => {
      if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      written.push(...b);
    });
    q.enqueue(start('k'));
    q.enqueue(sample(1));
    await q.flush();
    expect(q.stats()).to.include({ queued: 2, written: 0, dropped: 0, healthy: false });
    expect(q.stats().lastError).to.contain('ECONNREFUSED');

    down = false;
    await q.flush();
    expect(written).to.have.length(2);
    expect(q.stats()).to.include({ queued: 0, healthy: true });
  });

  it(`should bound the queue during a long outage ${TestTypes.UNIT}`, async () => {
    const q = new PersistenceQueue(
      async () => {
        throw new Error('timeout');
      },
      { maxSamples: 5, batchSize: 3 },
    );
    for (let i = 0; i < 20; i++) {
      q.enqueue(sample(i));
      await q.flush();
    }
    expect(q.stats().queuedSamples).to.equal(5);
    expect(q.stats().dropped).to.equal(15);
  });

  it(`should drop a batch that fails with a data error instead of retrying forever ${TestTypes.UNIT}`, async () => {
    let calls = 0;
    const q = new PersistenceQueue(async () => {
      calls++;
      throw Object.assign(new Error('invalid input'), { code: '22P02' });
    });
    q.enqueue(sample(1));
    await q.flush();
    await q.flush();
    expect(calls).to.equal(1);
    expect(q.stats()).to.include({ queued: 0, dropped: 1 });
  });

  it(`should classify data errors by SQLSTATE ${TestTypes.UNIT}`, () => {
    expect(isDataError({ code: '23505' })).to.equal(true);
    expect(isDataError({ code: '42P01' })).to.equal(true);
    expect(isDataError({ code: '57P01' })).to.equal(false);
    expect(isDataError(new Error('x'))).to.equal(false);
  });
});
