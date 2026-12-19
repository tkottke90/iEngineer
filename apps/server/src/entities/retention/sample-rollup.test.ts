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
import { TestTypes } from '../../../test/helpers/test-types.js';
import { SampleRollup } from './sample-rollup.js';

const T0 = new Date('2026-12-17T18:00:00Z');
const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();

/** A pool answering by SQL: two car samples of one tick, `telemetry` telemetry rows, and the counts in the transaction. */
function fakePool(
  opts: {
    car?: number;
    telemetry?: number;
    carInTx?: number;
    candidates?: string[];
    failOn?: RegExp;
  } = {},
) {
  const car = opts.car ?? 2;
  const telemetry = opts.telemetry ?? 3;
  const answer = (inTx: boolean) =>
    stub().callsFake(async (sql: string) => {
      const q = squash(sql);
      if (opts.failOn?.test(q)) throw new Error('boom');
      if (q.startsWith('SELECT s.session_key FROM sessions')) {
        return { rows: (opts.candidates ?? []).map((session_key) => ({ session_key })) };
      }
      if (q.startsWith('SELECT car_idx, car_class_id FROM session_cars')) return { rows: [] };
      if (q.startsWith('SELECT min(ts) AS lo')) return { rows: [{ lo: T0, hi: T0 }] };
      if (q.startsWith('SELECT ts, car_idx, lap')) {
        return {
          rows: Array.from({ length: car }, (_, i) => ({
            ts: T0,
            car_idx: i,
            lap: 2,
            lap_dist_pct: 0.25,
            position: i + 1,
            class_position: i + 1,
            gap_to_leader: i * 1.5,
          })),
        };
      }
      if (q.startsWith('SELECT count(*)::int AS n FROM car_samples'))
        return { rows: [{ n: inTx ? (opts.carInTx ?? car) : car }] };
      if (q.startsWith('SELECT count(*)::int AS n FROM telemetry_samples'))
        return { rows: [{ n: telemetry }] };
      return { rows: [], rowCount: 0 };
    });
  const client = { query: answer(true), release: stub() };
  const pool = {
    on: stub(),
    query: answer(false),
    connect: stub().resolves(client),
    end: stub().resolves(),
  };
  return { pool, client };
}

describe('SampleRollup', () => {
  let logger: { info: SinonStub; warn: SinonStub };
  let liveKeys: SinonStub;

  const create = (pool: unknown, opts = {}) =>
    new SampleRollup(
      'postgres://u:p@localhost:5432/db',
      logger as unknown as NamespacedLogger,
      { liveKeys },
      opts,
      () => pool as Pool,
    );
  const statements = (client: { query: SinonStub }) =>
    client.query.args.map(([sql]) => squash(String(sql)));

  beforeEach(() => {
    logger = { info: stub(), warn: stub() };
    liveKeys = stub().returns(['701:0']);
  });

  afterEach(() => restore());

  describe('constructor', () => {
    it(`should build a pool of its own with room for a long session's GROUP BY ${TestTypes.EXTERNAL}`, () => {
      const factory = stub().returns(fakePool().pool);

      new SampleRollup(
        'postgres://x',
        logger as unknown as NamespacedLogger,
        { liveKeys },
        {},
        factory,
      );

      assert.calledOnceWithMatch(factory, {
        connectionString: 'postgres://x',
        max: 2,
        statement_timeout: 60_000,
      });
    });
  });

  describe('#candidates', () => {
    it(`should ask for finished sessions not rolled up, leaving the live ones out ${TestTypes.EXTERNAL}`, async () => {
      const { pool } = fakePool({ candidates: ['600:0'] });

      const keys = await create(pool, {
        settleMs: 300_000,
        quietMs: 3_600_000,
        batch: 10,
      }).candidates();

      expect(keys).to.deep.equal(['600:0']);
      const [sql, params] = pool.query.firstCall.args;
      expect(squash(sql)).to.include(
        'WHERE s.samples_rolled_up_at IS NULL AND NOT (s.session_key = ANY($1::text[]))',
      );
      expect(squash(sql)).to.include('s.ended_at < now() - make_interval(secs => $2)');
      expect(params).to.deep.equal([['701:0'], 300, 3600, 10]);
    });
  });

  describe('#rollUp', () => {
    it(`should replace the session's rollups, fill the stats and mark it, in one repeatable-read transaction ${TestTypes.EXTERNAL}`, async () => {
      const { pool, client } = fakePool();

      await create(pool).rollUp('600:0');

      const sql = statements(client);
      expect(sql[0]).to.equal('BEGIN ISOLATION LEVEL REPEATABLE READ');
      expect(sql.slice(3, 6)).to.deep.equal([
        'DELETE FROM car_sample_buckets WHERE session_key = $1',
        'DELETE FROM car_sample_stats WHERE session_key = $1',
        'DELETE FROM telemetry_sample_stats WHERE session_key = $1',
      ]);
      expect(sql[6]).to.match(
        /^INSERT INTO car_sample_buckets \(session_key, car_idx, seq, bucket, x,/,
      );
      expect(sql[7]).to.match(/^INSERT INTO car_sample_stats/);
      expect(sql[8]).to.match(/^INSERT INTO telemetry_sample_stats/);
      expect(sql.slice(9)).to.deep.equal([
        'UPDATE sessions SET samples_rolled_up_at = now() WHERE session_key = $1',
        'COMMIT',
      ]);
      assert.calledOnce(client.release);
    });

    it(`should write one point per car with the explorer's values ${TestTypes.EXTERNAL}`, async () => {
      const { pool, client } = fakePool();

      await create(pool).rollUp('600:0');

      const insert = client.query.args.find(([sql]) =>
        /^INSERT INTO car_sample_buckets/.test(squash(String(sql))),
      )!;
      expect(insert[1].slice(0, 5)).to.deep.equal(['600:0', 0, 0, 22, 2.25]);
      expect(insert[1].slice(16, 21)).to.deep.equal(['600:0', 1, 0, 22, 2.25]);
    });

    it(`should roll back and leave the session unmarked when samples arrived meanwhile ${TestTypes.EXTERNAL}`, async () => {
      const { pool, client } = fakePool({ carInTx: 3 });

      const err = await create(pool)
        .rollUp('600:0')
        .catch((e: Error) => e);

      expect(err)
        .to.be.instanceOf(Error)
        .with.property('message')
        .that.matches(/changed while rolling up/);
      expect(statements(client)).to.include('ROLLBACK');
      expect(statements(client).some((s) => s.startsWith('UPDATE sessions'))).to.equal(false);
      assert.calledOnce(client.release);
    });

    it(`should roll back when a write fails ${TestTypes.EXTERNAL}`, async () => {
      const { pool, client } = fakePool({ failOn: /^INSERT INTO telemetry_sample_stats/ });

      await create(pool)
        .rollUp('600:0')
        .catch(() => {});

      expect(statements(client).slice(-1)).to.deep.equal(['ROLLBACK']);
    });

    it(`should mark a session without samples, with no rows ${TestTypes.EXTERNAL}`, async () => {
      const { pool, client } = fakePool({ car: 0, telemetry: 0 });
      pool.query
        .withArgs(match(/SELECT min\(ts\) AS lo/))
        .resolves({ rows: [{ lo: null, hi: null }] });

      await create(pool).rollUp('600:0');

      expect(
        statements(client).some((s) => s.startsWith('INSERT INTO car_sample_buckets')),
      ).to.equal(false);
      expect(statements(client)).to.include(
        'UPDATE sessions SET samples_rolled_up_at = now() WHERE session_key = $1',
      );
    });
  });

  describe('#sweep', () => {
    it(`should roll up each candidate and go on past a failure ${TestTypes.ORCHESTRATION}`, async () => {
      const rollup = create(fakePool({ candidates: ['600:0', '601:0'] }).pool);
      const rollUp = stub(rollup, 'rollUp');
      rollUp.withArgs('600:0').rejects(new Error('timeout'));
      rollUp.withArgs('601:0').resolves();

      await rollup.sweep();

      assert.calledTwice(rollUp);
      assert.calledWith(
        logger.warn,
        'Sample rollup failed; retried next sweep',
        match({ sessionKey: '600:0' }),
      );
      assert.calledWith(logger.info, 'Rolled up session samples', { sessionKey: '601:0' });
    });

    it(`should log and stop when the sessions cannot be listed ${TestTypes.ORCHESTRATION}`, async () => {
      const rollup = create(fakePool({ failOn: /^SELECT s\.session_key/ }).pool);
      const rollUp = stub(rollup, 'rollUp');

      await rollup.sweep();

      assert.notCalled(rollUp);
      assert.calledWith(logger.warn, 'Sample rollup could not list sessions');
    });

    it(`should run one sweep at a time ${TestTypes.ORCHESTRATION}`, async () => {
      const rollup = create(fakePool().pool);
      const candidates = stub(rollup, 'candidates').resolves([]);

      await Promise.all([rollup.sweep(), rollup.sweep()]);

      assert.calledOnce(candidates);
    });
  });

  describe('#start and #stop', () => {
    let clock: SinonFakeTimers;

    beforeEach(() => {
      clock = useFakeTimers();
    });

    afterEach(() => clock.restore());

    it(`should sweep at once, then every sweepMs ${TestTypes.ORCHESTRATION}`, async () => {
      const rollup = create(fakePool().pool, { sweepMs: 1_000 });
      const sweep = stub(rollup, 'sweep').resolves();

      rollup.start();
      await clock.tickAsync(2_000);

      expect(sweep.callCount).to.equal(3);
    });

    it(`should stop sweeping and end its pool ${TestTypes.ORCHESTRATION}`, async () => {
      const { pool } = fakePool();
      const rollup = create(pool, { sweepMs: 1_000 });
      const sweep = stub(rollup, 'sweep').resolves();
      rollup.start();

      await rollup.stop();
      await clock.tickAsync(5_000);

      assert.calledOnce(sweep);
      assert.calledOnce(pool.end);
    });
  });
});
