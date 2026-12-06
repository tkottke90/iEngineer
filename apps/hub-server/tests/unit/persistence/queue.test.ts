import { describe, it } from 'mocha';
import { expect } from 'chai';
import { PersistenceQueue, isDataError } from '../../../src/persistence/queue.js';
import { isBoundary } from '../../../src/persistence/records.js';
import { multiInsert } from '../../../src/persistence/pg-writer.js';
import type { PersistRecord } from '../../../src/persistence/records.js';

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
  it('treats per-car samples like player samples: droppable, not boundary', () => {
    const base = { sessionKey: 'k', carIdx: 1, driverId: null } as const;
    expect(isBoundary({ kind: 'car_sample', sample: {} as never })).to.equal(false);
    expect(isBoundary({ kind: 'sample', sample: {} as never })).to.equal(false);
    expect(isBoundary({ kind: 'stint', ...base } as never)).to.equal(true);
    expect(isBoundary({ kind: 'occupancy', ...base } as never)).to.equal(true);
    expect(isBoundary({ kind: 'incident', ...base } as never)).to.equal(true);
  });
});

describe('PersistenceQueue', () => {
  it('writes boundary records before samples', async () => {
    const batches: PersistRecord[][] = [];
    const q = new PersistenceQueue(async (b) => void batches.push(b));
    q.enqueue(sample(1));
    q.enqueue(start('k'));
    await q.flush();
    expect(batches[0].map((r) => r.kind)).to.deep.equal(['session_start', 'sample']);
    expect(q.stats()).to.include({ queued: 0, written: 2, dropped: 0, healthy: true });
  });

  it('enqueue never blocks and drops the oldest samples when full', () => {
    const q = new PersistenceQueue(async () => {}, { maxSamples: 3 });
    for (let i = 0; i < 5; i++) q.enqueue(sample(i));
    q.enqueue(start('k'));
    const s = q.stats();
    expect(s.queuedSamples).to.equal(3);
    expect(s.queuedBoundary).to.equal(1);
    expect(s.dropped).to.equal(2);
  });

  it('requeues on an outage, reports it, and drains once the database is back', async () => {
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

  it('bounds the queue during a long outage', async () => {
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

  it('drops a batch that fails with a data error instead of retrying forever', async () => {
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

  it('classifies data errors by SQLSTATE', () => {
    expect(isDataError({ code: '23505' })).to.equal(true);
    expect(isDataError({ code: '42P01' })).to.equal(true);
    expect(isDataError({ code: '57P01' })).to.equal(false);
    expect(isDataError(new Error('x'))).to.equal(false);
  });
});

describe('multiInsert', () => {
  it('numbers placeholders across rows', () => {
    const { text, values } = multiInsert(
      't',
      ['a', 'b'],
      [
        [1, 2],
        [3, 4],
      ],
      'ON CONFLICT DO NOTHING',
    );
    expect(text).to.equal('INSERT INTO t (a, b) VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING');
    expect(values).to.deep.equal([1, 2, 3, 4]);
  });
});
