import { expect } from 'chai';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { ExploreQuery } from '@iracing-engineer/types';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { ExploreConfigSchema } from '../../types/config.js';
import { isMetricError } from '../../types/metrics.js';
import { ExploreService, carsOfLines, type ExploreAccess } from './explore-service.js';

// Contract: pg@8.23.1 `new Pool(config)`, `on('error')`, `query(text, values)` → `{ rows }`, `end()`;
// a cancelled statement rejects with SQLSTATE 57014.

const CONFIG = ExploreConfigSchema.parse(undefined);
const OUTAGE = () =>
  Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
const pace: ExploreQuery = {
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  sessions: ['k1'],
  filter: {},
  window: { kind: 'all' },
  groupBy: [],
};
const ALL: ExploreAccess = new Map([['k1', 'all']]);

describe('ExploreService', () => {
  let pool: { on: SinonStub; query: SinonStub; end: SinonStub };
  let factory: SinonStub<[PoolConfig], Pool>;
  let logger: NamespacedLogger;

  const create = () =>
    new ExploreService('postgres://u:p@localhost:5432/db', logger, CONFIG, factory);
  /** The pool's answer to the query whose text includes `marker`. */
  const answer = (marker: string, rows: unknown[]) =>
    pool.query.withArgs(match((t: string) => t.includes(marker))).resolves({ rows });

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
    it(`should build a four-connection pool with the configured statement timeout, and a live one ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledTwice(factory);
      assert.calledWithExactly(factory.firstCall, {
        connectionString: 'postgres://u:p@localhost:5432/db',
        connectionTimeoutMillis: 3_000,
        statement_timeout: 30_000,
        max: 4,
      });
      assert.calledWithExactly(factory.secondCall, {
        connectionString: 'postgres://u:p@localhost:5432/db',
        connectionTimeoutMillis: 3_000,
        statement_timeout: 5_000,
        max: 2,
      });
    });

    it(`should handle idle client errors so they cannot crash the process ${TestTypes.EXTERNAL}`, () => {
      create();
      assert.calledTwice(pool.on);
      assert.alwaysCalledWithExactly(pool.on, 'error', match.func);
    });

    it(`should keep the query limits without the timeout and the per-user count ${TestTypes.UNIT}`, () => {
      expect(create().limits).to.deep.equal({
        maxSessions: 3,
        maxGroups: 2,
        maxLines: 20,
        defaultLines: 10,
        maxRows: 200,
        maxPoints: 1_000,
        sampleRefetchMs: 10_000,
      });
    });
  });

  describe('catalogue', () => {
    it(`should list every source with the limits ${TestTypes.UNIT}`, () => {
      const c = create().catalogue();
      expect(c.sources.map((s) => s.name)).to.deep.equal([
        'laps',
        'stints',
        'pit_stops',
        'car_samples',
        'telemetry_samples',
      ]);
      expect(c.limits.maxSessions).to.equal(3);
    });

    it(`should offer car picks where a metric names a car, and none where the source has no car ${TestTypes.UNIT}`, () => {
      const c = create().catalogue();
      const filters = (name: string) => c.sources.find((s) => s.name === name)!.filters;
      expect(filters('laps')).to.include('cars').and.not.include('carIdx');
      expect(filters('telemetry_samples')).to.not.include('cars');
    });
  });

  describe('run', () => {
    it(`should give each line its level by the reference, from the same query without the axis ${TestTypes.EXTERNAL}`, async () => {
      answer('WITH base', [
        { g0: 'a', x: 1, y: 90, npoints: 1, groups: 2 },
        { g0: 'b', x: 1, y: 95, npoints: 1, groups: 2 },
      ]);
      answer('min(v) AS value', [{ g0: 'a', value: '89.5', samples: 4, total: 2 }]);

      const result = await create().run(
        7,
        { ...pace, groupBy: ['driver'], axis: 'lap', reference: { aggregation: 'min' } },
        ALL,
      );

      expect(
        result.shape === 'series' && result.series.map((l) => [l.groups[0].id, l.reference]),
      ).to.deep.equal([
        ['a', 89.5],
        ['b', null],
      ]);
    });

    it(`should mark the pit stops of the lines' cars ${TestTypes.EXTERNAL}`, async () => {
      answer('WITH base', [{ g0: 3, x: 1, y: 90, npoints: 1, groups: 1 }]);
      answer('FROM pit_stops p', [{ session_key: 'k1', car_idx: 3, x: 12, v: 34.25 }]);

      const result = await create().run(
        7,
        { ...pace, groupBy: ['car'], axis: 'lap', markers: ['pits'] },
        ALL,
      );

      expect(result.shape === 'series' && result.markers).to.deep.equal([
        { kind: 'pits', sessionKey: 'k1', carIdx: 3, x: 12, label: 'Pit · 34.3 s' },
      ]);
      assert.calledWith(
        pool.query,
        match((t: string) => t.includes('FROM pit_stops p')),
        ['k1', [3]],
      );
    });

    it(`should run the built query and give the value with the sessions it ran over ${TestTypes.EXTERNAL}`, async () => {
      answer('avg(v)', [{ value: '90.5', samples: '3' }]);

      const result = await create().run(7, pace, ALL);

      expect(result).to.deep.include({
        shape: 'value',
        value: 90.5,
        samples: 3,
        carDataLimited: false,
        sessions: ['k1'],
      });
      expect(result.ms).to.be.a('number');
      assert.calledWithExactly(pool.query, match(/FROM laps t/), [['k1']]);
    });

    it(`should not ask which sessions rolled up for a boundary source ${TestTypes.EXTERNAL}`, async () => {
      await create().run(7, pace, ALL);
      assert.neverCalledWith(pool.query, match(/samples_rolled_up_at/));
    });

    it(`should read a rolled-up session's stats for a sample source ${TestTypes.EXTERNAL}`, async () => {
      answer('samples_rolled_up_at', [{ session_key: 'k1' }]);

      await create().run(7, { ...pace, source: 'car_samples', field: 'position' }, ALL);

      assert.calledWith(pool.query, match(/samples_rolled_up_at/), [['k1']]);
      assert.calledWith(pool.query, match(/FROM car_sample_stats t/));
    });

    it(`should label groups from each session's targets ${TestTypes.EXTERNAL}`, async () => {
      answer('GROUP BY g0', [{ g0: 3, value: 90, samples: 2, total: 1 }]);
      answer('FROM car_occupancy c', []);
      answer('UNION SELECT car_idx FROM session_cars', [
        { car_idx: 3, car_number: '42', team_name: 'Apex', car_class_id: 7, car_class_name: 'GT3' },
      ]);

      const result = await create().run(7, { ...pace, groupBy: ['car'] }, ALL);

      expect(result.shape === 'rows' && result.rows[0].groups[0].label).to.equal('#42 Apex');
    });

    it(`should label sessions by track and day when grouped by session ${TestTypes.EXTERNAL}`, async () => {
      answer('GROUP BY g0', [{ g0: 'k1', value: 90, samples: 2, total: 1 }]);
      answer('SELECT session_key, track_name, session_type, started_at', [
        { session_key: 'k1', track_name: 'Spa', started_at: new Date('2026-12-17T20:00:00Z') },
      ]);

      const result = await create().run(7, { ...pace, groupBy: ['session'] }, ALL);

      expect(result.shape === 'rows' && result.rows[0].groups[0].label).to.equal('Spa · 17 Dec');
    });

    it(`should mark car data limited when a session shows only the caller's cars ${TestTypes.UNIT}`, async () => {
      const result = await create().run(
        7,
        { ...pace, field: 'fuel_used', aggregation: 'sum' },
        new Map([['k1', [3]]]),
      );
      expect(result.carDataLimited).to.equal(true);
    });

    it(`should not mark field data limited ${TestTypes.UNIT}`, async () => {
      const result = await create().run(7, pace, new Map([['k1', [3]]]));
      expect(result.carDataLimited).to.equal(false);
    });

    it(`should answer timeout when the statement is cancelled ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(
        Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }),
      );

      const err = await create()
        .run(7, pace, ALL)
        .catch((e: unknown) => e);

      expect(isMetricError(err) && err.code).to.equal('timeout');
    });

    it(`should answer unavailable when the database cannot be reached ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(OUTAGE());

      const err = await create()
        .run(7, pace, ALL)
        .catch((e: unknown) => e);

      expect(isMetricError(err) && err.code).to.equal('unavailable');
    });

    it(`should pass any other database error on ${TestTypes.EXTERNAL}`, async () => {
      const boom = Object.assign(new Error('syntax error'), { code: '42601' });
      pool.query.rejects(boom);

      expect(
        await create()
          .run(7, pace, ALL)
          .catch((e: unknown) => e),
      ).to.equal(boom);
    });

    it(`should hold a user's third query until one of their two running ends ${TestTypes.ORCHESTRATION}`, async () => {
      let release!: () => void;
      const held = new Promise<{ rows: unknown[] }>((r) => (release = () => r({ rows: [] })));
      pool.query.returns(held);
      const service = create();

      // Three different queries: the same one would share a single run.
      void service.run(7, pace, ALL);
      void service.run(7, { ...pace, aggregation: 'min' }, ALL);
      const third = service.run(7, { ...pace, aggregation: 'max' }, ALL);
      await new Promise((r) => setImmediate(r));
      expect(pool.query.callCount).to.equal(2);

      release();
      await third;
      expect(pool.query.callCount).to.equal(3);
    });
  });

  describe('live results', () => {
    let livePool: { on: SinonStub; query: SinonStub; end: SinonStub };
    let versions: Record<string, number>;

    beforeEach(() => {
      livePool = {
        on: stub(),
        query: stub().resolves({ rows: [{ value: 91, samples: 2 }] }),
        end: stub().resolves(),
      };
      factory.onSecondCall().returns(livePool as unknown as Pool);
      versions = { laps: 3, car_samples: 9 };
    });

    const live = (service: ExploreService, stop = stub()) => {
      service.attachLive({ isLive: (k) => k === 'k1', versionsOf: () => ({ ...versions }), stop });
      return service;
    };

    it(`should say a result over no live session is not live ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await create().run(7, pace, ALL);

      expect(result).to.deep.include({ live: false, versions: {} });
    });

    it(`should run a query over a live session on the live pool and give the versions of the kinds it read ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await live(create()).run(7, pace, ALL);

      expect(result).to.deep.include({ live: true, versions: { k1: { laps: 3 } }, value: 91 });
      assert.calledOnce(livePool.query);
      assert.notCalled(pool.query);
    });

    it(`should give a viewer who asks the same the result already run ${TestTypes.ORCHESTRATION}`, async () => {
      const service = live(create());

      await service.run(7, pace, ALL);
      await service.run(8, pace, ALL);

      assert.calledOnce(livePool.query);
    });

    it(`should run again once a kind the query reads has moved on, not for another kind ${TestTypes.ORCHESTRATION}`, async () => {
      const service = live(create());
      await service.run(7, pace, ALL);

      versions.car_samples = 10;
      await service.run(7, pace, ALL);
      assert.calledOnce(livePool.query);

      versions.laps = 4;
      await service.run(7, pace, ALL);
      assert.calledTwice(livePool.query);
    });

    it(`should answer a cached result while the caller's own queries are still running ${TestTypes.ORCHESTRATION}`, async () => {
      const service = live(create());
      await service.run(7, pace, ALL);
      livePool.query.returns(new Promise(() => {}));
      void service.run(7, { ...pace, aggregation: 'min' }, ALL);
      void service.run(7, { ...pace, aggregation: 'max' }, ALL);

      const cached = await service.run(7, pace, ALL);

      expect(cached).to.deep.include({ value: 91 });
    });

    it(`should stop the live signals with the service ${TestTypes.ORCHESTRATION}`, async () => {
      const stop = stub();
      await live(create(), stop).stop();

      assert.calledOnce(stop);
    });
  });

  describe('sessions', () => {
    it(`should list the viewer's newest sessions ${TestTypes.EXTERNAL}`, async () => {
      answer('FROM sessions s', [
        {
          session_key: 'k1',
          track_name: 'Spa',
          session_type: 'Race',
          started_at: new Date(0),
          ended_at: null,
        },
      ]);

      const sessions = await create().sessions(1, { userId: 7 });

      expect(sessions.map((s) => s.sessionKey)).to.deep.equal(['k1']);
      assert.calledWith(pool.query, match(/user_sessions/), [1, 7]);
    });
  });

  describe('stop', () => {
    it(`should close both pools ${TestTypes.EXTERNAL}`, async () => {
      await create().stop();
      assert.calledTwice(pool.end);
    });
  });
});

describe('carsOfLines', () => {
  const line = (carIdx: number | undefined, session?: string) => ({
    groups: session ? [{ dimension: 'session' as const, id: session, label: session }] : [],
    points: [],
    ...(carIdx === undefined ? {} : { carIdx }),
  });

  it(`should take the cars of the car lines, per session ${TestTypes.UNIT}`, () => {
    expect(
      carsOfLines([line(3, 'b'), line(5, 'a'), line(3, 'b')], ['a', 'b'], ['session']),
    ).to.deep.equal(
      new Map([
        ['b', [3]],
        ['a', [5]],
      ]),
    );
  });

  it(`should take the cars the picks named when the query picks cars ${TestTypes.UNIT}`, () => {
    const picks = new Map([
      ['a', { cars: [1, 2], byCar: new Map(), unresolved: [] }],
      ['b', { cars: [], byCar: new Map(), unresolved: [] }],
    ]);
    expect(carsOfLines([line(undefined)], ['a', 'b'], [], picks)).to.deep.equal(
      new Map([['a', [1, 2]]]),
    );
  });

  it(`should give no cars for lines that are no car's ${TestTypes.UNIT}`, () => {
    expect(carsOfLines([line(undefined)], ['a'], [])).to.deep.equal(new Map());
  });
});
