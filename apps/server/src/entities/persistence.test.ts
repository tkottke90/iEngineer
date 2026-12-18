import { expect } from 'chai';
import {
  assert,
  match,
  restore,
  stub,
  useFakeTimers,
  type SinonFakeTimers,
  type SinonStub,
} from 'sinon';
import type { Pool } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { LiveFrame } from '@iracing-engineer/types';
import { Persistence, type PersistenceConfig } from './persistence.js';
import { PersistenceQueue } from './persistence-queue.js';
import { TelemetryStore } from './telemetry-store.js';
import type { PersistRecord } from '../types/persist-records.js';
import { TestTypes } from '../../test/helpers/test-types.js';

// Contract: pg@8.23.1 (`new Pool(config)`, `on('error')`, `query(text)`, `connect()`, `end()`).

const URL = 'postgres://engineer:secret@localhost:5432/iracing_engineer';
const CONFIG: PersistenceConfig = {
  queueMax: 10_000,
  boundaryMax: 2_000,
  flushMs: 60_000,
  sampleHz: 1,
  retentionDays: 30,
  shutdownDrainMs: 5_000,
};
const HOUR_MS = 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

const endedSession: PersistRecord = { kind: 'session_end', sessionKey: '9001:0', endedAt: NOW };

function liveFrame(playerCarIdx: number | null, ts = NOW): LiveFrame {
  return { ts, clientId: 'c1', playerCarIdx, sessionTime: 1, lap: 1, lapDistPct: 0.1 } as LiveFrame;
}

describe('Persistence', () => {
  let pool: { on: SinonStub; query: SinonStub; connect: SinonStub; end: SinonStub };
  let client: { query: SinonStub; release: SinonStub };
  let factory: SinonStub;
  let logger: NamespacedLogger;

  const create = (config: PersistenceConfig = CONFIG) =>
    new Persistence(URL, config, logger, factory);

  beforeEach(() => {
    client = { query: stub().resolves({ rowCount: 0, rows: [] }), release: stub() };
    pool = {
      on: stub(),
      query: stub().resolves({
        command: 'SELECT',
        rowCount: 1,
        rows: [{ '?column?': 1 }],
        fields: [],
        oid: 0,
      }),
      connect: stub().resolves(client),
      end: stub().resolves(),
    };
    factory = stub().returns(pool as unknown as Pool);
    logger = {
      info: stub(),
      warn: stub(),
      error: stub(),
      debug: stub(),
    } as unknown as NamespacedLogger;
  });

  afterEach(() => {
    restore();
  });

  describe('constructor', () => {
    it(`should build a two-connection pool from the connection string ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledOnceWithExactly(factory, {
        connectionString: URL,
        connectionTimeoutMillis: 3_000,
        statement_timeout: 10_000,
        max: 2,
      });
    });

    it(`should not connect until something is written or pinged ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.notCalled(pool.connect);
      assert.notCalled(pool.query);
    });

    it(`should handle idle client errors so they cannot crash the process ${TestTypes.EXTERNAL}`, () => {
      create();

      const onError = pool.on.getCalls().find((c) => c.args[0] === 'error')?.args[1] as (
        err: Error,
      ) => void;
      expect(() =>
        onError(new Error('terminating connection due to administrator command')),
      ).to.not.throw();
    });
  });

  describe('enqueue', () => {
    it(`should queue a record without touching the database ${TestTypes.UNIT}`, () => {
      const persistence = create();

      persistence.enqueue(endedSession);

      expect(persistence.stats()).to.include({ queued: 1, queuedBoundary: 1 });
      assert.notCalled(pool.connect);
    });

    it(`should bound the samples queue at queueMax ${TestTypes.UNIT}`, () => {
      const persistence = create({ ...CONFIG, queueMax: 2 });
      const sample = { kind: 'sample', sample: { sessionKey: 'k', ts: 1 } } as PersistRecord;

      persistence.enqueue(sample);
      persistence.enqueue(sample);
      persistence.enqueue(sample);

      expect(persistence.stats()).to.include({ queuedSamples: 2, dropped: 1 });
    });
  });

  describe('stats', () => {
    it(`should report an empty, healthy queue before anything is written ${TestTypes.UNIT}`, () => {
      expect(create().stats()).to.deep.equal({
        queued: 0,
        queuedBoundary: 0,
        queuedSamples: 0,
        written: 0,
        dropped: 0,
        lastError: null,
        lastErrorAt: null,
        lastFlushAt: null,
        healthy: true,
      });
    });
  });

  describe('ping', () => {
    let clock: SinonFakeTimers;

    beforeEach(() => {
      clock = useFakeTimers({ now: NOW });
    });

    afterEach(() => {
      clock.restore();
    });

    it(`should run SELECT 1 on the pool ${TestTypes.EXTERNAL}`, async () => {
      await create().ping(1_000);

      assert.calledOnceWithExactly(pool.query, 'SELECT 1');
    });

    it(`should resolve true when PostgreSQL answers ${TestTypes.EXTERNAL}`, async () => {
      expect(await create().ping(1_000)).to.equal(true);
    });

    it(`should resolve false when the query fails ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
      );

      expect(await create().ping(1_000)).to.equal(false);
    });

    it(`should resolve false when PostgreSQL does not answer within the timeout ${TestTypes.EXTERNAL}`, async () => {
      pool.query.returns(new Promise(() => {}));

      const result = create().ping(1_000);
      await clock.tickAsync(1_000);

      expect(await result).to.equal(false);
    });

    it(`should still wait at one millisecond short of the timeout ${TestTypes.EXTERNAL}`, async () => {
      let answer: () => void = () => {};
      pool.query.returns(new Promise<void>((resolve) => (answer = resolve)));

      const result = create().ping(1_000);
      await clock.tickAsync(999);
      answer();

      expect(await result).to.equal(true);
    });
  });

  describe('start', () => {
    let clock: SinonFakeTimers;
    let telemetry: TelemetryStore;
    let driverId: SinonStub;

    beforeEach(() => {
      clock = useFakeTimers({ now: NOW });
      telemetry = new TelemetryStore();
      telemetry.setSessionKey('9001:0');
      driverId = stub().returns('841653');
    });

    afterEach(() => {
      clock.restore();
    });

    it(`should flush the queue every flushMs ${TestTypes.EXTERNAL}`, async () => {
      const persistence = create({ ...CONFIG, flushMs: 500 });
      persistence.enqueue(endedSession);
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });

      await clock.tickAsync(499);
      assert.notCalled(pool.connect);
      await clock.tickAsync(1);

      assert.calledOnce(pool.connect);
    });

    it(`should sample the player's car at sampleHz ${TestTypes.ORCHESTRATION}`, async () => {
      const enqueue = stub(PersistenceQueue.prototype, 'enqueue');
      telemetry.setLive(liveFrame(3), NOW);
      create({ ...CONFIG, sampleHz: 2 }).start({
        sources: () => [{ telemetry, carIdx: 3, driverId }],
      });

      await clock.tickAsync(500);

      assert.calledOnce(enqueue);
    });

    it(`should attach the car and its driver to each sample ${TestTypes.ORCHESTRATION}`, async () => {
      const enqueue = stub(PersistenceQueue.prototype, 'enqueue');
      telemetry.setLive(liveFrame(3), NOW);
      create().start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });

      await clock.tickAsync(1_000);

      assert.calledOnce(driverId);
      expect((enqueue.firstCall.args[0] as { sample: object }).sample).to.include({
        carIdx: 3,
        driverId: '841653',
      });
    });

    it(`should sample two cars of one session in the same second ${TestTypes.ORCHESTRATION}`, async () => {
      const enqueue = stub(PersistenceQueue.prototype, 'enqueue');
      telemetry.setLive(liveFrame(3), NOW);
      create().start({
        sources: () => [
          { telemetry, carIdx: 3, driverId },
          { telemetry, carIdx: 5, driverId },
        ],
      });

      await clock.tickAsync(1_000);

      expect(
        enqueue.args.map(([r]) => (r as { sample: { carIdx: number } }).sample.carIdx),
      ).to.deep.equal([3, 5]);
    });

    it(`should keep a null driver from the lookup ${TestTypes.ORCHESTRATION}`, async () => {
      const enqueue = stub(PersistenceQueue.prototype, 'enqueue');
      driverId.returns(null);
      telemetry.setLive(liveFrame(3), NOW);
      create().start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });

      await clock.tickAsync(1_000);

      expect(
        (enqueue.firstCall.args[0] as { sample: { driverId: string | null } }).sample.driverId,
      ).to.equal(null);
    });

    it(`should apply retention at start with retentionDays ${TestTypes.EXTERNAL}`, async () => {
      create({ ...CONFIG, retentionDays: 14 }).start({
        sources: () => [{ telemetry, carIdx: 3, driverId }],
      });

      await clock.tickAsync(0);

      const calls = pool.query
        .getCalls()
        .map((c) => [String(c.args[0]).replace(/\s+/g, ' ').split(' AND ')[0], c.args[1]]);
      expect(calls.slice(0, 2)).to.deep.equal([
        ['DELETE FROM telemetry_samples WHERE ts < now() - make_interval(days => $1)', [14]],
        ['DELETE FROM car_samples WHERE ts < now() - make_interval(days => $1)', [14]],
      ]);
    });

    it(`should apply retention again an hour after start ${TestTypes.EXTERNAL}`, async () => {
      create().start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });
      await clock.tickAsync(0);
      pool.query.resetHistory();

      await clock.tickAsync(HOUR_MS - 1);
      assert.notCalled(pool.query);
      await clock.tickAsync(1);

      assert.calledWith(
        pool.query,
        match(/^DELETE FROM telemetry_samples WHERE ts < now\(\) - make_interval/),
      );
    });

    it(`should warn of sessions whose samples retention kept because they have not rolled up ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(async (sql: string) =>
        /samples_rolled_up_at IS NULL/.test(sql)
          ? { rows: [{ session_key: '601:0' }] }
          : { rowCount: 0, rows: [] },
      );
      create({ ...CONFIG, retentionDays: 14 }).start({
        sources: () => [{ telemetry, carIdx: 3, driverId }],
      });

      await clock.tickAsync(0);

      assert.calledWith(
        logger.warn as SinonStub,
        'Retention kept samples of sessions not rolled up',
        {
          sessions: ['601:0'],
          retentionDays: 14,
        },
      );
    });

    it(`should keep running retention after a failed run ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(
        Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }),
      );
      create().start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });

      await clock.tickAsync(2 * HOUR_MS);

      // At start, then twice hourly; a failed run stops after its first statement.
      expect(pool.query.callCount).to.equal(3);
    });

    it(`should hold at most boundaryMax boundary records while the database is down ${TestTypes.ORCHESTRATION}`, async () => {
      pool.connect.rejects(
        Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      );
      const persistence = create({ ...CONFIG, boundaryMax: 1 });
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });
      persistence.enqueue(endedSession);
      persistence.enqueue({ ...endedSession, sessionKey: '9002:0' });

      await clock.tickAsync(CONFIG.flushMs);

      expect(persistence.stats().queuedBoundary).to.equal(1);
    });

    it(`should start only once when called twice ${TestTypes.ORCHESTRATION}`, async () => {
      const enqueue = stub(PersistenceQueue.prototype, 'enqueue');
      telemetry.setLive(liveFrame(3), NOW);
      const persistence = create();
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId }] });

      await clock.tickAsync(1_000);

      assert.calledOnce(enqueue);
    });
  });

  describe('onWritten', () => {
    it(`should tell each listener of a batch once it is committed ${TestTypes.ORCHESTRATION}`, async () => {
      const persistence = create();
      const a = stub();
      const b = stub();
      persistence.onWritten(a);
      persistence.onWritten(b);
      persistence.enqueue(endedSession);

      await persistence.stop();

      assert.calledOnceWithExactly(a, [endedSession]);
      assert.calledOnceWithExactly(b, [endedSession]);
    });

    it(`should stop telling a listener once it unsubscribes ${TestTypes.ORCHESTRATION}`, async () => {
      const persistence = create();
      const listener = stub();
      persistence.onWritten(listener)();
      persistence.enqueue(endedSession);

      await persistence.stop();

      assert.notCalled(listener);
    });

    it(`should log a failing listener and still tell the others ${TestTypes.ORCHESTRATION}`, async () => {
      const persistence = create();
      const after = stub();
      persistence.onWritten(() => {
        throw new Error('boom');
      });
      persistence.onWritten(after);
      persistence.enqueue(endedSession);

      await persistence.stop();

      assert.calledOnce(after);
      assert.calledWith(
        logger.error as SinonStub,
        'A written-batch listener failed',
        match({ error: 'Error: boom' }),
      );
    });
  });

  describe('stop', () => {
    let clock: SinonFakeTimers;
    let telemetry: TelemetryStore;

    beforeEach(() => {
      clock = useFakeTimers({ now: NOW });
      telemetry = new TelemetryStore();
      telemetry.setSessionKey('9001:0');
    });

    afterEach(() => {
      clock.restore();
    });

    it(`should stop sampling ${TestTypes.ORCHESTRATION}`, async () => {
      const persistence = create();
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId: () => null }] });
      await persistence.stop();
      const enqueue = stub(PersistenceQueue.prototype, 'enqueue');
      telemetry.setLive(liveFrame(3, NOW + 1), Date.now());

      await clock.tickAsync(5_000);

      assert.notCalled(enqueue);
    });

    it(`should stop the retention job ${TestTypes.EXTERNAL}`, async () => {
      const persistence = create();
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId: () => null }] });
      await persistence.stop();
      pool.query.resetHistory();

      await clock.tickAsync(2 * HOUR_MS);

      assert.notCalled(pool.query);
    });

    it(`should stop the periodic flush ${TestTypes.EXTERNAL}`, async () => {
      const persistence = create({ ...CONFIG, flushMs: 500 });
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId: () => null }] });
      await persistence.stop();
      persistence.enqueue(endedSession);

      await clock.tickAsync(5_000);

      assert.notCalled(pool.connect);
    });

    it(`should make a final flush, then close the pool ${TestTypes.EXTERNAL}`, async () => {
      const persistence = create();
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId: () => null }] });
      persistence.enqueue(endedSession);

      await persistence.stop();

      assert.callOrder(client.release, pool.end);
      expect(persistence.stats()).to.include({ queued: 0, written: 1 });
    });

    it(`should close the pool when the final flush fails ${TestTypes.EXTERNAL}`, async () => {
      pool.connect.rejects(
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
      );
      const persistence = create();
      persistence.start({ sources: () => [{ telemetry, carIdx: 3, driverId: () => null }] });
      persistence.enqueue(endedSession);

      await persistence.stop();

      assert.calledOnce(pool.end);
      expect(persistence.stats()).to.include({ queued: 1, healthy: false });
    });

    it(`should log the records written when the drain empties the queue ${TestTypes.ORCHESTRATION}`, async () => {
      const persistence = create();
      persistence.enqueue(endedSession);

      await persistence.stop();

      assert.calledOnceWithExactly(logger.info as SinonStub, 'Persistence drained', { written: 1 });
      assert.notCalled(logger.warn as SinonStub);
    });

    it(`should warn with what was left when a write fails during the drain ${TestTypes.ORCHESTRATION}`, async () => {
      pool.connect.rejects(
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
      );
      const persistence = create();
      persistence.enqueue(endedSession);

      await persistence.stop();

      assert.calledOnceWithExactly(
        logger.warn as SinonStub,
        'Persistence stopped with unwritten records',
        {
          written: 0,
          boundary: 1,
          samples: 0,
          reason: 'write_failed',
          lastError: 'connect ECONNREFUSED 127.0.0.1:5432',
        },
      );
    });

    it(`should stop draining once shutdownDrainMs has passed ${TestTypes.ORCHESTRATION}`, async () => {
      client.query.callsFake(async () => {
        clock.tick(10);
        return { rowCount: 0, rows: [] };
      });
      const persistence = create({ ...CONFIG, shutdownDrainMs: 5 });
      for (let i = 0; i < 501; i++) persistence.enqueue(endedSession);

      await persistence.stop();

      assert.calledOnceWithExactly(
        logger.warn as SinonStub,
        'Persistence stopped with unwritten records',
        {
          written: 500,
          boundary: 1,
          samples: 0,
          reason: 'deadline',
          lastError: null,
        },
      );
    });

    it(`should resolve when closing the pool fails ${TestTypes.EXTERNAL}`, async () => {
      pool.end.rejects(new Error('Called end on pool more than once'));
      const persistence = create();

      await persistence.stop();

      assert.calledOnce(pool.end);
    });

    it(`should close the pool when it was never started ${TestTypes.EXTERNAL}`, async () => {
      await create().stop();

      assert.calledOnce(pool.end);
    });
  });
});
