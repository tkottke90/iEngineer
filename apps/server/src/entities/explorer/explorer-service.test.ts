import { expect } from 'chai';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { ExplorerSnapshot } from '@iracing-engineer/types';
import { assert, match, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { BUILTINS } from '../metrics/builtins.js';
import { type ExplorerAccess, ExplorerService, type ExplorerDeps } from './explorer-service.js';

// Contract: pg@8.23.1 `new Pool(config)`, `on('error')`, `query(text, values)`, `end()`.

const NOW = 1_797_098_400_000;
const AT = new Date(NOW);

const snapshot = (sessionKey: string, live: boolean, o: Partial<ExplorerSnapshot> = {}): ExplorerSnapshot => ({
  sessionKey,
  live,
  stale: false,
  builtAt: new Date(NOW).toISOString(),
  cars: [
    { carIdx: 0, carNumber: '7', teamName: null, carClassId: 1, carClassName: 'GT3' },
    { carIdx: 3, carNumber: '9', teamName: null, carClassId: 1, carClassName: 'GT3' },
  ],
  drivers: [],
  stints: [],
  occupancy: [],
  pitStops: [],
  laps: [{ carIdx: 0, lap: 1, stintNo: 1, lapInStint: 1, driverId: 'a', lapTime: 90, fuelUsed: 2, flags: [] }],
  series: [],
  ...o,
});

const metricRow = {
  id: 7,
  name: 'Average lap time',
  description: null,
  definition: BUILTINS[0].definition,
  builtin: true,
  slug: 'avg_lap',
  user_id: null,
  created_at: AT,
  updated_at: AT,
};

describe('ExplorerService', () => {
  let pool: { on: SinonStub; query: SinonStub; end: SinonStub };
  let build: SinonStub;
  let deps: ExplorerDeps & {
    liveKeys: SinonStub;
    playerCarIdx: SinonStub;
    publish: SinonStub;
    subscriberCount: SinonStub;
  };
  let logger: NamespacedLogger;
  let service: ExplorerService;

  beforeEach(() => {
    pool = {
      on: stub(),
      query: stub().callsFake(async (text: string) => {
        if (/FROM metrics/.test(text)) return { rows: [metricRow] };
        if (/FROM sessions/.test(text)) return { rows: [] };
        return { rows: [{ value: '91.5', samples: '3', partial: false }] };
      }),
      end: stub().resolves(),
    };
    build = stub().callsFake(async (_pool: Pool, key: string, live: boolean) => snapshot(key, live));
    deps = {
      liveKeys: stub().returns(['live:0']),
      playerCarIdx: stub().returns(null),
      publish: stub(),
      subscriberCount: stub().returns(1),
      build,
    };
    logger = { info: stub(), warn: stub(), error: stub(), debug: stub() } as unknown as NamespacedLogger;
    service = new ExplorerService(
      'postgres://u:p@localhost:5432/db',
      logger,
      deps,
      stub<[PoolConfig], Pool>().returns(pool as unknown as Pool),
    );
  });

  afterEach(async () => {
    await service.stop();
    restore();
  });

  describe('cache', () => {
    it(`should keep the rebuilt snapshot ${TestTypes.ORCHESTRATION}`, async () => {
      await service.refreshSession('live:0', true);

      expect(service.getCached('live:0')).to.include({ sessionKey: 'live:0', live: true, stale: false });
    });

    it(`should serve the previous snapshot as stale when a rebuild fails ${TestTypes.ORCHESTRATION}`, async () => {
      await service.refreshSession('live:0', true);
      build.rejects(new Error('connect ECONNREFUSED'));

      const again = await service.refreshSession('live:0', true);

      expect(again).to.include({ sessionKey: 'live:0', stale: true });
    });

    it(`should throw when a rebuild fails with nothing cached ${TestTypes.ORCHESTRATION}`, async () => {
      build.rejects(new Error('connect ECONNREFUSED'));

      const err = await service.refreshSession('never:0', false).catch((e: unknown) => e);

      expect(err).to.be.instanceOf(Error);
    });

    it(`should answer an unavailable slice when a finished session cannot be built ${TestTypes.ORCHESTRATION}`, async () => {
      build.rejects(new Error('connect ECONNREFUSED'));

      const slice = await service.slice({ session: 'old:0' });

      expect(slice).to.include({ state: 'unavailable', sessionKey: 'old:0' });
    });

    it(`should build a finished session once and then serve it from memory ${TestTypes.ORCHESTRATION}`, async () => {
      await service.slice({ session: 'old:0' });
      await service.slice({ session: 'old:0' });

      assert.calledOnce(build);
    });

    it(`should keep only the three most recently used finished sessions ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers({ now: NOW, toFake: ['Date'] });
      try {
        for (const key of ['a:0', 'b:0', 'c:0', 'd:0']) {
          await service.ensureCompleted(key);
          clock.tick(1_000);
        }
      } finally {
        clock.restore();
      }

      expect(service.getCached('a:0')).to.equal(null);
      expect(service.getCached('d:0')).to.not.equal(null);
    });
  });

  describe('feed', () => {
    let clock: SinonFakeTimers;

    beforeEach(() => {
      clock = useFakeTimers({ now: NOW });
      service.start();
    });

    afterEach(() => {
      clock.restore();
    });

    it(`should rebuild the live session after a lap ${TestTypes.ORCHESTRATION}`, async () => {
      service.notify('lap');
      await clock.tickAsync(0);

      assert.calledWith(build, match.any, 'live:0', true);
    });

    it(`should not rebuild on a telemetry frame ${TestTypes.ORCHESTRATION}`, async () => {
      service.notify('live');
      await clock.tickAsync(500);

      assert.notCalled(build);
    });

    it(`should tell subscribers which session changed after a rebuild ${TestTypes.ORCHESTRATION}`, async () => {
      service.notify('lap');
      await clock.tickAsync(0);

      assert.calledOnceWithExactly(deps.publish, 'live:0', {
        type: 'explorer:changed',
        details: { sessionKey: 'live:0', builtAt: new Date(NOW).toISOString(), stale: false },
      });
    });

    it(`should not rebuild a live session nobody watches ${TestTypes.ORCHESTRATION}`, async () => {
      deps.subscriberCount.returns(0);

      service.notify('lap');
      await clock.tickAsync(0);

      assert.notCalled(build);
      assert.notCalled(deps.publish);
    });

    it(`should rebuild each watched live session and tell its own room ${TestTypes.ORCHESTRATION}`, async () => {
      deps.liveKeys.returns(['live:0', 'other:0', 'quiet:0']);
      deps.subscriberCount.withArgs('quiet:0').returns(0);

      service.notify('lap');
      await clock.tickAsync(0);

      assert.calledWith(build, match.any, 'live:0', true);
      assert.calledWith(build, match.any, 'other:0', true);
      assert.neverCalledWith(build, match.any, 'quiet:0', match.any);
      expect(deps.publish.args.map(([key]) => key)).to.deep.equal(['live:0', 'other:0']);
    });

    it(`should read a session that just ended once more, in full ${TestTypes.ORCHESTRATION}`, async () => {
      service.notify('lap');
      await clock.tickAsync(0);
      deps.liveKeys.returns(['next:0']);

      service.notify('session');
      await clock.tickAsync(5_000);

      assert.calledWith(build, match.any, 'live:0', false);
      assert.calledWith(build, match.any, 'next:0', true);
    });
  });

  describe('#slice', () => {
    it(`should show the player's car by default in the live session ${TestTypes.ORCHESTRATION}`, async () => {
      deps.playerCarIdx.returns(3);
      await service.refreshSession('live:0', true);

      const slice = await service.slice({});

      expect(slice.selectedCars).to.deep.equal([3]);
    });

    it(`should show the first car with laps by default in a finished session ${TestTypes.ORCHESTRATION}`, async () => {
      const slice = await service.slice({ session: 'old:0' });

      expect(slice.selectedCars).to.deep.equal([0]);
    });

    it(`should answer an empty slice when there is no session at all ${TestTypes.ORCHESTRATION}`, async () => {
      deps.liveKeys.returns([]);

      const slice = await service.slice({});

      expect(slice).to.include({ state: 'empty', sessionKey: null });
    });

    it(`should offer the metrics that match the data point ${TestTypes.ORCHESTRATION}`, async () => {
      await service.refreshSession('live:0', true);

      const slice = await service.slice({ point: 'lap_time' });

      expect(slice.metrics).to.deep.equal([{ id: 7, name: 'Average lap time' }]);
    });

    it(`should evaluate the chosen metric once per car within the live cache window ${TestTypes.ORCHESTRATION}`, async () => {
      await service.refreshSession('live:0', true);
      const evaluations = () => pool.query.getCalls().filter((c) => !/FROM (metrics|sessions)/.test(c.args[0])).length;

      await service.slice({ point: 'lap_time', metric: '7', cars: '0' });
      await service.slice({ point: 'lap_time', metric: '7', cars: '0' });

      expect(evaluations()).to.equal(1);
    });

    it(`should report the evaluated metric line for the car ${TestTypes.ORCHESTRATION}`, async () => {
      await service.refreshSession('live:0', true);

      const slice = await service.slice({ point: 'lap_time', metric: '7', cars: '0' });

      expect(slice.metricLines).to.deep.equal([
        { carIdx: 0, driverId: null, value: 91.5, samples: 3, partial: false },
      ]);
    });

    describe('access', () => {
      const sessionsQueries = () => pool.query.getCalls().filter((c) => /FROM sessions/.test(c.args[0]));
      const jane = (over: Partial<ExplorerAccess> = {}): ExplorerAccess => ({
        viewer: { userId: 7 },
        liveKey: 'live:0',
        carsOf: () => Promise.resolve(new Set([0])),
        ...over,
      });

      it(`should list only the caller's sessions in the picker ${TestTypes.ORCHESTRATION}`, async () => {
        await service.refreshSession('live:0', true);

        await service.slice({}, jane());

        const [list] = sessionsQueries();
        expect(list.args[0]).to.match(/FROM user_sessions us/);
        expect(list.args[1]).to.deep.equal([30, 7]);
      });

      it(`should default to the caller's own live session ${TestTypes.ORCHESTRATION}`, async () => {
        deps.liveKeys.returns(['live:0', 'other:0']);
        await service.refreshSession('other:0', true);

        const slice = await service.slice({}, jane({ liveKey: 'other:0' }));

        expect(slice).to.include({ sessionKey: 'other:0', liveSessionKey: 'other:0' });
      });

      it(`should keep each caller's session list apart ${TestTypes.ORCHESTRATION}`, async () => {
        await service.refreshSession('live:0', true);

        await service.slice({}, jane());
        await service.slice({}, jane({ viewer: { userId: 9 } }));

        expect(sessionsQueries().map((c) => c.args[1][1])).to.deep.equal([7, 9]);
      });

      it(`should hide the live session from a caller not bound to it ${TestTypes.ORCHESTRATION}`, async () => {
        await service.refreshSession('live:0', true);

        const slice = await service.slice({}, jane({ liveKey: null }));

        expect(slice).to.include({ state: 'empty', sessionKey: null, liveSessionKey: null });
      });

      it(`should offer the built-ins and the caller's own metrics as reference lines ${TestTypes.ORCHESTRATION}`, async () => {
        await service.refreshSession('live:0', true);

        await service.slice({ point: 'lap_time', metric: '7', cars: '0' }, jane({ userId: 7 }));

        const list = pool.query.getCalls().find((c) => /FROM metrics/.test(c.args[0]));
        expect(list?.args[1]).to.deep.equal([7]);
      });

      it(`should offer only the built-ins when the caller is not known ${TestTypes.ORCHESTRATION}`, async () => {
        await service.refreshSession('live:0', true);

        await service.slice({ point: 'lap_time', metric: '7', cars: '0' }, jane());

        const list = pool.query.getCalls().find((c) => /FROM metrics/.test(c.args[0]));
        expect(list?.args[1]).to.deep.equal([null]);
      });

      it(`should narrow a metric over car data to the caller's cars ${TestTypes.ORCHESTRATION}`, async () => {
        const fuelRow = { ...metricRow, definition: { ...metricRow.definition, field: 'fuel_used' } };
        pool.query.callsFake(async (text: string) => {
          if (/FROM metrics/.test(text)) return { rows: [fuelRow] };
          if (/FROM sessions/.test(text)) return { rows: [] };
          return { rows: [{ value: '2.5', samples: '3', partial: false }] };
        });
        await service.refreshSession('live:0', true);

        await service.slice({ point: 'fuel_used', metric: '7', cars: '0' }, jane());

        const evaluation = pool.query.getCalls().find((c) => /ANY/.test(c.args[0]));
        expect(evaluation?.args[1]).to.deep.include([0]);
      });
    });
  });

  describe('#stop', () => {
    it(`should end the pool ${TestTypes.EXTERNAL}`, async () => {
      await service.stop();

      assert.calledOnce(pool.end);
    });
  });
});
