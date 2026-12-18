// Ported from apps/hub-server/tests/unit/persistence/queue.test.ts; the multiInsert case lives in
// src/utils/pg-writer.utils.test.ts.
import { expect } from 'chai';
import { useFakeTimers } from 'sinon';
import { PersistenceQueue, isDataError } from './persistence-queue.js';
import { isBoundary } from '../types/persist-records.js';
import type { PersistRecord } from '../types/persist-records.js';
import { TestTypes } from '../../test/helpers/test-types.js';

const sample = (ts: number): PersistRecord => ({
  kind: 'sample',
  sample: {
    sessionKey: 'k',
    carIdx: 0,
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
  describe('onWritten', () => {
    it(`should hand over a batch once it is written ${TestTypes.ORCHESTRATION}`, async () => {
      const seen: (readonly PersistRecord[])[] = [];
      const q = new PersistenceQueue(async () => {}, { onWritten: (b) => seen.push(b) });
      q.enqueue(start('k'));

      expect(await q.flush()).to.equal('written');
      expect(seen.map((b) => b.map((r) => r.kind))).to.deep.equal([['session_start']]);
    });

    it(`should not hand over a batch that was put back for an outage ${TestTypes.ORCHESTRATION}`, async () => {
      let calls = 0;
      const q = new PersistenceQueue(
        async () => {
          throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
        },
        { onWritten: () => calls++ },
      );
      q.enqueue(start('k'));

      expect(await q.flush()).to.equal('requeued');
      expect(calls).to.equal(0);
    });

    it(`should not hand over a batch dropped for bad data ${TestTypes.ORCHESTRATION}`, async () => {
      let calls = 0;
      const q = new PersistenceQueue(
        async () => {
          throw Object.assign(new Error('bad'), { code: '22P02' });
        },
        { onWritten: () => calls++ },
      );
      q.enqueue(start('k'));

      expect(await q.flush()).to.equal('dropped');
      expect(calls).to.equal(0);
    });

    it(`should keep a batch written when the listener throws ${TestTypes.ORCHESTRATION}`, async () => {
      const q = new PersistenceQueue(async () => {}, {
        onWritten: () => {
          throw new Error('listener');
        },
      });
      q.enqueue(start('k'));

      expect(await q.flush()).to.equal('written');
      expect(q.stats()).to.include({ queued: 0, written: 1, healthy: true });
    });
  });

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
    expect(isDataError({ code: '57P01' })).to.equal(false);
    expect(isDataError(new Error('x'))).to.equal(false);
  });

  it(`should treat a bad value (22P02) as a data error ${TestTypes.UNIT}`, () => {
    expect(isDataError({ code: '22P02' })).to.equal(true);
  });

  it(`should treat a syntax error (42601) as a data error ${TestTypes.UNIT}`, () => {
    expect(isDataError({ code: '42601' })).to.equal(true);
  });

  it(`should not treat a missing table (42P01) as a data error ${TestTypes.UNIT}`, () => {
    expect(isDataError({ code: '42P01' })).to.equal(false);
  });

  it(`should not treat a missing column (42703) as a data error ${TestTypes.UNIT}`, () => {
    expect(isDataError({ code: '42703' })).to.equal(false);
  });

  it(`should not treat a missing table reported as sqlState as a data error ${TestTypes.UNIT}`, () => {
    expect(isDataError({ sqlState: '42P01' })).to.equal(false);
  });

  it(`should requeue a batch when its table is missing ${TestTypes.EXTERNAL}`, async () => {
    const q = new PersistenceQueue(async () => {
      throw Object.assign(new Error('relation "laps" does not exist'), { code: '42P01' });
    });
    q.enqueue(sample(1));

    expect(await q.flush()).to.equal('requeued');
  });
});

const OUTAGE = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
const DATA_ERROR = () => Object.assign(new Error('invalid input'), { code: '22P02' });

/** A promise whose resolution the test controls. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('PersistenceQueue#flush', () => {
  it(`should report idle when nothing is queued ${TestTypes.UNIT}`, async () => {
    const q = new PersistenceQueue(async () => {});

    expect(await q.flush()).to.equal('idle');
  });

  it(`should report written when the writer accepts the batch ${TestTypes.UNIT}`, async () => {
    const q = new PersistenceQueue(async () => {});
    q.enqueue(sample(1));

    expect(await q.flush()).to.equal('written');
  });

  it(`should report dropped when the writer fails with a data error ${TestTypes.UNIT}`, async () => {
    const q = new PersistenceQueue(async () => {
      throw DATA_ERROR();
    });
    q.enqueue(sample(1));

    expect(await q.flush()).to.equal('dropped');
  });

  it(`should report requeued when the writer fails with a connection error ${TestTypes.UNIT}`, async () => {
    const q = new PersistenceQueue(async () => {
      throw OUTAGE();
    });
    q.enqueue(sample(1));

    expect(await q.flush()).to.equal('requeued');
  });

  it(`should return the running flush instead of starting a second one ${TestTypes.UNIT}`, async () => {
    const gate = deferred();
    let calls = 0;
    const q = new PersistenceQueue(async () => {
      calls++;
      await gate.promise;
    });
    q.enqueue(sample(1));

    const first = q.flush();
    const second = q.flush();
    gate.resolve();

    expect(second).to.equal(first);
    expect(await second).to.equal('written');
    expect(calls).to.equal(1);
  });
});

describe('PersistenceQueue#stop', () => {
  it(`should write batch after batch until the queue is empty ${TestTypes.UNIT}`, async () => {
    const batches: number[] = [];
    const q = new PersistenceQueue(async (b) => void batches.push(b.length));
    for (let i = 0; i < 1_200; i++) q.enqueue(sample(i));

    const result = await q.stop({ deadlineMs: 5_000 });

    expect(batches).to.deep.equal([500, 500, 200]);
    expect(result).to.deep.equal({
      written: 1_200,
      left: { boundary: 0, samples: 0 },
      reason: 'drained',
    });
  });

  it(`should wait for a running flush before draining ${TestTypes.UNIT}`, async () => {
    const gate = deferred();
    const order: string[] = [];
    let first = true;
    const q = new PersistenceQueue(
      async () => {
        if (first) {
          first = false;
          await gate.promise;
          order.push('running flush');
        } else {
          order.push('drain');
        }
      },
      { batchSize: 1 },
    );
    q.enqueue(sample(1));
    q.enqueue(sample(2));
    void q.flush();

    const stopped = q.stop({ deadlineMs: 5_000 });
    gate.resolve();
    const result = await stopped;

    expect(order).to.deep.equal(['running flush', 'drain']);
    expect(result.reason).to.equal('drained');
  });

  it(`should stop at a connection error and report what was left ${TestTypes.UNIT}`, async () => {
    let calls = 0;
    const q = new PersistenceQueue(async () => {
      calls++;
      if (calls === 2) throw OUTAGE();
    });
    for (let i = 0; i < 1_200; i++) q.enqueue(sample(i));
    q.enqueue(start('k'));

    const result = await q.stop({ deadlineMs: 5_000 });

    expect(calls).to.equal(2);
    expect(result).to.deep.equal({
      written: 500,
      left: { boundary: 0, samples: 701 },
      reason: 'write_failed',
    });
  });

  it(`should keep draining after a batch dropped for a data error ${TestTypes.UNIT}`, async () => {
    let calls = 0;
    const q = new PersistenceQueue(
      async () => {
        calls++;
        if (calls === 1) throw DATA_ERROR();
      },
      { batchSize: 2 },
    );
    for (let i = 0; i < 4; i++) q.enqueue(sample(i));

    const result = await q.stop({ deadlineMs: 5_000 });

    expect(result).to.deep.equal({
      written: 2,
      left: { boundary: 0, samples: 0 },
      reason: 'drained',
    });
  });

  it(`should stop once the deadline has passed and report what was left ${TestTypes.UNIT}`, async () => {
    const clock = useFakeTimers({ now: 0, toFake: ['Date'] });
    try {
      const q = new PersistenceQueue(async () => void clock.tick(3_000));
      for (let i = 0; i < 1_200; i++) q.enqueue(sample(i));

      const result = await q.stop({ deadlineMs: 5_000 });

      expect(result).to.deep.equal({
        written: 1_000,
        left: { boundary: 0, samples: 200 },
        reason: 'deadline',
      });
    } finally {
      clock.restore();
    }
  });

  it(`should report drained with nothing written when the queue is empty ${TestTypes.UNIT}`, async () => {
    const q = new PersistenceQueue(async () => {});

    const result = await q.stop({ deadlineMs: 5_000 });

    expect(result).to.deep.equal({
      written: 0,
      left: { boundary: 0, samples: 0 },
      reason: 'drained',
    });
  });
});
