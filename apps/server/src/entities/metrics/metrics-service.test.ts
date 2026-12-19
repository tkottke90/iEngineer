import { expect } from 'chai';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import {
  assert,
  match,
  restore,
  stub,
  useFakeTimers,
  type SinonFakeTimers,
  type SinonStub,
} from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { MetricRow } from '../../types/metrics.js';
import { BUILTINS } from './builtins.js';
import { MetricsService } from './metrics-service.js';

// Contract: pg@8.23.1 `new Pool(config)`, `on('error')`, `query(text, values)`, `end()`.

const AT = new Date('2026-12-13T12:00:00.000Z');
const OUTAGE = () =>
  Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });

const metric = (o: Partial<MetricRow> = {}): MetricRow => ({
  id: 5,
  name: 'Average lap time',
  description: null,
  definition: BUILTINS[0].definition,
  builtin: true,
  slug: 'avg_lap',
  userId: null,
  owned: false,
  createdAt: AT.toISOString(),
  updatedAt: AT.toISOString(),
  ...o,
});

describe('MetricsService', () => {
  let pool: { on: SinonStub; query: SinonStub; end: SinonStub };
  let factory: SinonStub<[PoolConfig], Pool>;
  let logger: NamespacedLogger;

  const create = () =>
    new MetricsService('postgres://u:p@localhost:5432/db', logger, { maxPerUser: 25 }, factory);
  const userRow = {
    id: '9',
    name: 'Mine',
    description: null,
    definition: BUILTINS[0].definition,
    builtin: false,
    slug: 'mine',
    user_id: 7,
    created_at: AT,
    updated_at: AT,
  };

  beforeEach(() => {
    pool = { on: stub(), query: stub().resolves({ rows: [] }), end: stub().resolves() };
    factory = stub<[PoolConfig], Pool>().returns(pool as unknown as Pool);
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
    it(`should build a two-connection pool with a 3 s statement timeout ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledOnceWithExactly(factory, {
        connectionString: 'postgres://u:p@localhost:5432/db',
        connectionTimeoutMillis: 3_000,
        statement_timeout: 3_000,
        max: 2,
      });
    });

    it(`should handle idle client errors so they cannot crash the process ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledOnceWithExactly(pool.on, 'error', match.func);
    });
  });

  describe('methods', () => {
    it(`should list the built-ins and the caller's metrics on its own pool ${TestTypes.EXTERNAL}`, async () => {
      await create().list(7);

      assert.calledOnceWithExactly(pool.query, match(/FROM metrics/), [7]);
    });

    it(`should turn a database outage into an unavailable MetricError ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(OUTAGE());

      const err = await create()
        .list(7)
        .catch((e: unknown) => e);

      expect(err).to.include({ code: 'unavailable', statusCode: 503 });
    });

    it(`should create within the configured limit ${TestTypes.EXTERNAL}`, async () => {
      pool.query.resolves({ rows: [userRow] });

      await create().create(7, { name: 'Mine', definition: BUILTINS[0].definition });

      expect(pool.query.firstCall.args[1].slice(-2)).to.deep.equal([7, 25]);
    });
  });

  describe('#onChange', () => {
    it(`should tell listeners whose metrics changed after a save ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.resolves({ rows: [userRow] });
      const service = create();
      const listener = stub();
      service.onChange(listener);

      await service.create(7, { name: 'Mine', definition: BUILTINS[0].definition });

      assert.calledOnceWithExactly(listener, 7);
    });

    it(`should tell listeners after an update, a delete and a copy ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.resolves({ rows: [userRow] });
      const service = create();
      const listener = stub();
      service.onChange(listener);

      await service.update(7, 9, { name: 'Mine', definition: BUILTINS[0].definition });
      await service.delete(7, 9);
      await service.clone(7, 9);

      expect(listener.args).to.deep.equal([[7], [7], [7]]);
    });

    it(`should not tell listeners when the save fails ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();
      const listener = stub();
      service.onChange(listener);

      await service.create(7, { name: 'Mine', definition: BUILTINS[0].definition }).catch(() => {});

      assert.notCalled(listener);
    });

    it(`should log a failing listener and still answer ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.resolves({ rows: [userRow] });
      const service = create();
      service.onChange(() => {
        throw new Error('boom');
      });

      const row = await service.create(7, { name: 'Mine', definition: BUILTINS[0].definition });

      expect(row.id).to.equal(9);
      assert.calledOnce(logger.warn as SinonStub);
    });

    it(`should stop telling a listener once it unsubscribes ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.resolves({ rows: [userRow] });
      const service = create();
      const listener = stub();
      service.onChange(listener)();

      await service.create(7, { name: 'Mine', definition: BUILTINS[0].definition });

      assert.notCalled(listener);
    });
  });

  describe('#drivingTime', () => {
    it(`should query driving time on its own pool ${TestTypes.EXTERNAL}`, async () => {
      pool.query.resolves({
        rows: [{ driver_id: 'a', driver_name: 'A', seconds: '600', stints: '1', laps: '5' }],
      });

      const rows = await create().drivingTime('77:0', 5);

      expect(rows).to.deep.equal([
        { driverId: 'a', driverName: 'A', seconds: 600, stints: 1, laps: 5 },
      ]);
      assert.calledOnceWithExactly(pool.query, match(/FROM car_occupancy/), [
        '77:0',
        5,
        match.date,
      ]);
    });

    it(`should turn a database outage into an unavailable MetricError ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(OUTAGE());

      const err = await create()
        .drivingTime('77:0', 5)
        .catch((e: unknown) => e);

      expect(err).to.include({ code: 'unavailable' });
    });
  });

  describe('#evaluate', () => {
    it(`should evaluate a value metric to a single value ${TestTypes.EXTERNAL}`, async () => {
      pool.query.resolves({ rows: [{ value: '91.5', samples: '3', partial: false }] });

      expect(await create().evaluate(metric(), '77:0', {})).to.include({
        value: 91.5,
        status: 'ok',
      });
    });

    it(`should evaluate a series metric to points ${TestTypes.EXTERNAL}`, async () => {
      pool.query.resolves({ rows: [{ x: '2', y: '90.4', partial: false }] });
      const series = metric({
        definition: { ...BUILTINS[0].definition, shape: 'series', groupBy: 'lap' },
      });

      expect(await create().evaluate(series, '77:0', {})).to.deep.include({
        points: [{ x: 2, y: 90.4 }],
      });
    });
  });

  describe('#seed', () => {
    let clock: SinonFakeTimers;

    beforeEach(() => {
      clock = useFakeTimers();
    });

    afterEach(() => {
      clock.restore();
    });

    it(`should seed the built-ins on its pool ${TestTypes.EXTERNAL}`, async () => {
      await create().seed();

      assert.calledWith(pool.query, match(/INSERT INTO metrics/));
    });

    it(`should not reject when seeding fails ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.rejects(OUTAGE());

      await create().seed();

      assert.calledWith(
        logger.warn as SinonStub,
        'Seeding built-in metrics failed; retrying',
        match({ retryMs: 2_000 }),
      );
    });

    it(`should retry after 2 s, then 4 s ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.rejects(OUTAGE());
      await create().seed();

      await clock.tickAsync(2_000);
      await clock.tickAsync(4_000);

      const delays = (logger.warn as SinonStub)
        .getCalls()
        .map((c) => (c.args[1] as { retryMs: number }).retryMs);
      expect(delays).to.deep.equal([2_000, 4_000, 8_000]);
    });

    it(`should cap the retry delay at 30 s ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.rejects(OUTAGE());
      await create().seed(10);

      assert.calledWith(logger.warn as SinonStub, match.string, match({ retryMs: 30_000 }));
    });

    it(`should stop retrying once seeding succeeds ${TestTypes.ORCHESTRATION}`, async () => {
      pool.query.onFirstCall().rejects(OUTAGE());
      await create().seed();

      await clock.tickAsync(2_000);
      const calls = pool.query.callCount;
      await clock.tickAsync(60_000);

      expect(pool.query.callCount).to.equal(calls);
    });
  });

  describe('#stop', () => {
    it(`should end the pool ${TestTypes.EXTERNAL}`, async () => {
      await create().stop();

      assert.calledOnce(pool.end);
    });

    it(`should cancel a pending seed retry ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers();
      pool.query.rejects(OUTAGE());
      const service = create();
      await service.seed();

      await service.stop();
      pool.query.resetHistory();
      await clock.tickAsync(60_000);
      clock.restore();

      assert.notCalled(pool.query);
    });

    it(`should resolve when ending the pool fails ${TestTypes.EXTERNAL}`, async () => {
      pool.end.rejects(new Error('Called end on pool more than once'));

      await create().stop();
    });
  });
});
