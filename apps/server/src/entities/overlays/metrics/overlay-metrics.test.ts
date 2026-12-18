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
import { TestTypes } from '../../../../test/helpers/test-types.js';
import { MetricError, type MetricDefinition, type MetricRow } from '../../../types/metrics.js';
import type { StandingRow } from './aliases.js';
import { entryKey } from './types.js';
import { OverlayMetrics, type OverlayMetricsDeps } from './overlay-metrics.js';

// The "rebuildOverlayMetrics" cases of apps/hub-server/tests/unit/overlays/metrics/evaluator.test.ts, on an instance
// and one scenario per test, plus the server's pool, defaults and lifecycle.
// Contract: pg@8.23.1 `new Pool(config)`, `on('error')`, `query(text, values)`, `end()`.

const OUTAGE = () =>
  Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });

const lapDef: MetricDefinition = {
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  filter: {},
  window: { kind: 'all' },
};
const row = (id: number, slug: string | null, over: Partial<MetricRow> = {}): MetricRow => ({
  id,
  name: `m${id}`,
  description: null,
  definition: lapDef,
  builtin: false,
  slug,
  userId: null,
  owned: false,
  createdAt: 't',
  updatedAt: 'u1',
  ...over,
});
const standings: StandingRow[] = [1, 2, 3, 4, 5, 6, 7].map((i) => ({
  carIdx: i,
  position: i,
  classPosition: i,
  className: 'GT3',
}));
const OK = { value: 92, samples: 3, partial: false, status: 'ok' as const };

describe('OverlayMetrics', () => {
  let pool: { on: SinonStub; query: SinonStub; end: SinonStub };
  let factory: SinonStub<[PoolConfig], Pool>;
  let logger: NamespacedLogger;
  let calls: string[];
  let bumps: number;
  let d: OverlayMetricsDeps;

  const create = () => new OverlayMetrics('postgres://u:p@localhost:5432/db', logger, d, factory);

  beforeEach(() => {
    pool = { on: stub(), query: stub().resolves({ rows: [] }), end: stub().resolves() };
    factory = stub<[PoolConfig], Pool>().returns(pool as unknown as Pool);
    logger = {
      info: stub(),
      warn: stub(),
      error: stub(),
      debug: stub(),
    } as unknown as NamespacedLogger;
    calls = [];
    bumps = 0;
    d = {
      sessionKey: () => 'k',
      aliases: () => ({ standings, playerIdx: 4, cameraIdx: 7 }),
      occupant: (i) => `d${i}`,
      bump: () => void bumps++,
      loadMetrics: async () => [row(1, 'pace')],
      loadTeammates: async () => [
        { id: 'd4', name: 'Me' },
        { id: 'dX', name: 'Mate' },
      ],
      evalValue: async (_k, _d, t) => {
        calls.push(t.kind === 'session' ? 'session' : `${t.kind}:${t.id}`);
        return OK;
      },
      evalSeries: async () => ({ points: [{ x: 1, y: 2 }], partial: false, status: 'ok' }),
    };
  });

  afterEach(() => {
    restore();
  });

  describe('#rebuild', () => {
    it(`should evaluate every warm car once: the aliases and the cars around the player ${TestTypes.ORCHESTRATION}`, async () => {
      await create().rebuild();

      // player 4, ahead 3, behind 5, leader 1, camera 7, neighbours 2..6
      expect(calls.filter((c) => c.startsWith('car')).sort()).to.deep.equal([
        'car:1',
        'car:2',
        'car:3',
        'car:4',
        'car:5',
        'car:6',
        'car:7',
      ]);
    });

    it(`should evaluate the driver aliases and the team once each ${TestTypes.ORCHESTRATION}`, async () => {
      await create().rebuild();

      expect(calls.filter((c) => c.startsWith('driver')).sort()).to.deep.equal([
        'driver:d4',
        'driver:d7',
        'driver:dX',
      ]);
    });

    it(`should evaluate no target twice ${TestTypes.ORCHESTRATION}`, async () => {
      await create().rebuild();

      expect(new Set(calls).size).to.equal(calls.length);
    });

    it(`should redraw once after a rebuild ${TestTypes.ORCHESTRATION}`, async () => {
      await create().rebuild();

      expect(bumps).to.equal(1);
    });

    it(`should offer the exposed metrics after a rebuild ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();

      await m.rebuild();

      expect(m.exposed().map((e) => e.slug)).to.deep.equal(['pace']);
    });

    it(`should evaluate nothing on a second rebuild within the fresh window ${TestTypes.ORCHESTRATION}`, async () => {
      d.now = () => 1_000;
      const m = create();
      await m.rebuild();
      calls.length = 0;

      d.now = () => 2_000;
      await m.rebuild();

      expect(calls).to.deep.equal([]);
    });

    it(`should evaluate again once entries are older than the fresh window ${TestTypes.ORCHESTRATION}`, async () => {
      d.now = () => 1_000;
      const m = create();
      await m.rebuild();
      calls.length = 0;

      d.now = () => 10_000;
      await m.rebuild();

      expect(calls.length).to.be.greaterThan(0);
    });

    it(`should evaluate only the car and driver the camera just reached ${TestTypes.ORCHESTRATION}`, async () => {
      const wide: StandingRow[] = [
        ...standings,
        { carIdx: 9, position: 9, classPosition: 9, className: 'GT3' },
      ];
      d.now = () => 1_000;
      d.aliases = () => ({ standings: wide, playerIdx: 4, cameraIdx: 7 });
      const m = create();
      await m.rebuild();
      calls.length = 0;

      d.now = () => 2_000;
      d.aliases = () => ({ standings: wide, playerIdx: 4, cameraIdx: 9 });
      await m.rebuild();

      expect(calls).to.deep.equal(['car:9', 'driver:d9']);
    });

    it(`should use the series evaluator for a series metric ${TestTypes.ORCHESTRATION}`, async () => {
      d.loadMetrics = async () => [
        row(2, 'trend', { definition: { ...lapDef, shape: 'series', groupBy: 'lap' } }),
      ];
      const m = create();

      await m.rebuild();

      const e = m.current.entries.get(entryKey(2, { kind: 'car', id: 4 }));
      expect((e!.result as { points: unknown[] }).points).to.have.length(1);
    });

    it(`should leave out metrics without a slug ${TestTypes.ORCHESTRATION}`, async () => {
      d.loadMetrics = async () => [row(1, 'pace'), row(2, null)];
      const m = create();

      await m.rebuild();

      expect(m.exposed().map((e) => e.id)).to.deep.equal([1]);
    });

    it(`should drop a metric and its values once it is no longer exposed ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();
      await m.rebuild();

      d.loadMetrics = async () => [];
      await m.rebuild();

      expect([m.exposed().length, m.current.entries.size]).to.deep.equal([0, 0]);
    });

    it(`should evaluate an edited metric again at once ${TestTypes.ORCHESTRATION}`, async () => {
      d.now = () => 1_000;
      const m = create();
      await m.rebuild();
      calls.length = 0;

      d.loadMetrics = async () => [row(1, 'pace', { updatedAt: 'u2' })];
      d.now = () => 1_500;
      await m.rebuild();

      expect(calls.length).to.be.greaterThan(0);
    });

    it(`should keep only values of the edited metric's new definition ${TestTypes.ORCHESTRATION}`, async () => {
      d.now = () => 1_000;
      const m = create();
      await m.rebuild();

      d.loadMetrics = async () => [row(1, 'pace', { updatedAt: 'u2' })];
      d.now = () => 1_500;
      await m.rebuild();

      expect([...m.current.entries.values()].every((e) => e.stamp === 'u2')).to.equal(true);
    });

    it(`should keep the previous value marked stale when an evaluation fails ${TestTypes.ORCHESTRATION}`, async () => {
      d.now = () => 1_000;
      const m = create();
      await m.rebuild();

      d.evalValue = async () => {
        throw new MetricError('timeout', 'slow');
      };
      d.now = () => 20_000;
      await m.rebuild();

      const e = m.current.entries.get(entryKey(1, { kind: 'car', id: 4 }))!;
      expect([e.stale, (e.result as { value: number }).value]).to.deep.equal([true, 92]);
    });

    it(`should stop evaluating once the database is unavailable ${TestTypes.ORCHESTRATION}`, async () => {
      let asked = 0;
      d.evalValue = async () => {
        asked++;
        throw new MetricError('unavailable', 'down');
      };

      await create().rebuild();

      expect(asked).to.be.at.most(2); // one per worker, then both stop
    });

    it(`should keep evaluating the other targets after an unexpected error ${TestTypes.ORCHESTRATION}`, async () => {
      let asked = 0;
      d.evalValue = async () => {
        asked++;
        throw new Error('boom');
      };

      await create().rebuild();

      // 7 cars, 3 drivers and the whole session, every one tried
      expect(asked).to.equal(11);
    });

    it(`should cap the evaluations of one rebuild ${TestTypes.ORCHESTRATION}`, async () => {
      d.maxEvaluations = 3;

      await create().rebuild();

      expect(calls).to.have.length(3);
    });

    it(`should clear values but keep the metric list when there is no session ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();
      await m.rebuild();

      d.sessionKey = () => null;
      await m.rebuild();

      expect([m.current.sessionKey, m.current.entries.size, m.exposed().length]).to.deep.equal([
        null,
        0,
        1,
      ]);
    });

    it(`should reject with the error when the metric list cannot be read ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();
      await m.rebuild();
      d.loadMetrics = async () => {
        throw new Error('db down');
      };

      const err = await m.rebuild().catch((e: unknown) => e);

      expect(String(err)).to.contain('db down');
    });

    it(`should keep serving the old values marked stale when the list cannot be read ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();
      await m.rebuild();
      d.loadMetrics = async () => {
        throw new Error('db down');
      };

      await m.rebuild().catch(() => {});

      expect([...m.current.entries.values()].every((e) => e.stale)).to.equal(true);
    });

    it(`should keep the previous teammates when they cannot be loaded ${TestTypes.ORCHESTRATION}`, async () => {
      d.now = () => 1_000;
      const m = create();
      await m.rebuild();

      d.loadTeammates = async () => {
        throw new Error('db down');
      };
      await m.rebuild();

      expect(m.current.teammates.map((t) => t.id)).to.deep.equal(['d4', 'dX']);
    });
  });

  describe('owners and access', () => {
    it(`should evaluate the session alias with no target ${TestTypes.ORCHESTRATION}`, async () => {
      await create().rebuild();

      expect(calls).to.include('session');
    });

    it(`should pass the key holder's cars to every evaluation ${TestTypes.ORCHESTRATION}`, async () => {
      const seen: unknown[] = [];
      d.cars = async () => [4];
      d.evalValue = async (_k, _d, _t, cars) => {
        seen.push(cars);
        return OK;
      };

      await create().rebuild();

      expect(seen).to.not.be.empty;
      expect(seen.every((c) => JSON.stringify(c) === '[4]')).to.equal(true);
    });

    it(`should read no car data when the key holder's access cannot be read ${TestTypes.ORCHESTRATION}`, async () => {
      const seen: unknown[] = [];
      d.cars = async () => {
        throw new Error('membership down');
      };
      d.evalValue = async (_k, _d, _t, cars) => {
        seen.push(cars);
        return OK;
      };

      await create().rebuild();

      expect(seen[0]).to.deep.equal([]);
    });

    it(`should leave out a metric whose slug a built-in already has ${TestTypes.ORCHESTRATION}`, async () => {
      d.loadMetrics = async () => [
        row(1, 'best_lap', { builtin: true }),
        row(2, 'best_lap', { userId: 7 }),
      ];

      const m = create();
      await m.rebuild();

      expect(m.exposed().map((e) => e.id)).to.deep.equal([1]);
    });
  });

  describe('#reload', () => {
    it(`should rebuild at once, outside the refresher's interval ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();
      const rebuild = stub(m, 'rebuild').resolves();

      m.reload();

      assert.calledOnce(rebuild);
    });

    it(`should run once more after a running reload, however many came meanwhile ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();
      let finish!: () => void;
      const rebuild = stub(m, 'rebuild')
        .onFirstCall()
        .returns(new Promise<void>((r) => (finish = r)))
        .onSecondCall()
        .resolves();

      m.reload();
      m.reload();
      m.reload();
      expect(rebuild.callCount).to.equal(1);
      finish();
      await new Promise((r) => setImmediate(r));

      expect(rebuild.callCount).to.equal(2);
    });

    it(`should log a failed reload and allow the next ${TestTypes.ORCHESTRATION}`, async () => {
      const m = create();
      const rebuild = stub(m, 'rebuild').rejects(new Error('boom'));

      m.reload();
      await new Promise((r) => setImmediate(r));
      m.reload();

      assert.calledTwice(rebuild);
    });
  });

  describe('#input', () => {
    it(`should serve a value evaluated for the current definition ${TestTypes.UNIT}`, async () => {
      const m = create();
      await m.rebuild();

      expect(m.input(d.occupant).get(1, { kind: 'car', id: 4 })?.result).to.deep.equal(OK);
    });

    it(`should serve nothing for a target never evaluated ${TestTypes.UNIT}`, async () => {
      const m = create();
      await m.rebuild();

      expect(m.input(d.occupant).get(1, { kind: 'car', id: 42 })).to.equal(undefined);
    });

    it(`should carry the exposed list and the teammates ${TestTypes.UNIT}`, async () => {
      const m = create();
      await m.rebuild();
      const input = m.input(d.occupant);

      expect([input.exposed.length, input.teammates.length]).to.deep.equal([1, 2]);
    });

    it(`should start empty before the first rebuild ${TestTypes.UNIT}`, () => {
      const input = create().input(d.occupant);

      expect([input.exposed.length, input.teammates.length]).to.deep.equal([0, 0]);
    });
  });

  describe('defaults', () => {
    beforeEach(() => {
      delete d.loadMetrics;
      delete d.loadTeammates;
      delete d.evalValue;
      delete d.evalSeries;
    });

    it(`should build a two-connection pool with 3 s timeouts ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledOnceWithExactly(factory, {
        connectionString: 'postgres://u:p@localhost:5432/db',
        connectionTimeoutMillis: 3_000,
        statement_timeout: 3_000,
        max: 2,
      });
    });

    it(`should handle pool errors ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledOnceWithExactly(pool.on, 'error', match.func);
    });

    it(`should read the built-ins only when the overlay has no owner ${TestTypes.EXTERNAL}`, async () => {
      await create().rebuild();

      assert.calledWith(pool.query, match(/FROM metrics/), [null]);
    });

    it(`should read the built-ins and the owner's metrics ${TestTypes.EXTERNAL}`, async () => {
      d.ownerId = 7;

      await create().rebuild();

      assert.calledWith(pool.query, match(/FROM metrics/), [7]);
    });

    it(`should reject as unavailable when the database refuses the connection ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(OUTAGE());

      const err = await create()
        .rebuild()
        .catch((e: unknown) => e);

      expect(err).to.include({ name: 'MetricError', code: 'unavailable' });
    });
  });

  describe('lifecycle', () => {
    let clock: SinonFakeTimers;
    let rebuild: SinonStub;
    let m: OverlayMetrics;

    beforeEach(() => {
      clock = useFakeTimers({ now: 100_000 });
      m = create();
      rebuild = stub(m, 'rebuild').resolves();
    });

    afterEach(async () => {
      await m.stop();
      clock.restore();
    });

    it(`should rebuild once on start ${TestTypes.ORCHESTRATION}`, async () => {
      m.start();
      await clock.tickAsync(10);

      assert.calledOnce(rebuild);
    });

    it(`should rebuild after a lap once the 5 s window has passed ${TestTypes.ORCHESTRATION}`, async () => {
      m.start();
      await clock.tickAsync(10);

      m.notify('lap');
      await clock.tickAsync(5_000);

      assert.calledTwice(rebuild);
    });

    it(`should rebuild within 1 s of a camera cut ${TestTypes.ORCHESTRATION}`, async () => {
      m.start();
      await clock.tickAsync(10);

      m.notify('camera');
      await clock.tickAsync(1_000);

      assert.calledTwice(rebuild);
    });

    it(`should not rebuild for a telemetry frame ${TestTypes.ORCHESTRATION}`, async () => {
      m.start();
      await clock.tickAsync(10);

      m.notify('live');
      await clock.tickAsync(5_000);

      assert.calledOnce(rebuild);
    });

    it(`should not rebuild before start ${TestTypes.ORCHESTRATION}`, async () => {
      m.notify('lap');
      await clock.tickAsync(20_000);

      assert.notCalled(rebuild);
    });

    it(`should stop rebuilding after stop ${TestTypes.ORCHESTRATION}`, async () => {
      m.start();
      await clock.tickAsync(10);

      await m.stop();
      await clock.tickAsync(30_000);

      assert.calledOnce(rebuild);
    });

    it(`should end the pool on stop ${TestTypes.EXTERNAL}`, async () => {
      await m.stop();

      assert.calledOnce(pool.end);
    });
  });
});
