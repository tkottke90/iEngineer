import { expect } from 'chai';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import { assert, match, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { OverlayService } from './overlay-service.js';

// Contract: pg@8.23.1 `new Pool(config)`, `on('error')`, `query(text)` → `{ rows }`, `connect()` → client with `query`
// and `release`, `end()`.

const AT = '2026-12-13T12:00:00.000Z';
const OUTAGE = () => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
const overlayRow = {
  id: 1,
  slug: 'driver-tag',
  name: 'Driver tag',
  width: null,
  height: null,
  poll_ms: 500,
  live: true,
  style_id: null,
  created_at: AT,
  updated_at: AT,
};

describe('OverlayService', () => {
  let pool: { on: SinonStub; query: SinonStub; connect: SinonStub; end: SinonStub };
  /** The overlay metrics evaluator's own pool: the factory's second pool. */
  let metricsPool: { on: SinonStub; query: SinonStub; end: SinonStub };
  let client: { query: SinonStub; release: SinonStub };
  let factory: SinonStub<[PoolConfig], Pool>;
  let logger: NamespacedLogger;
  let clock: SinonFakeTimers;
  let staticRoot: string;
  let stored: unknown[];
  let down: boolean;

  const create = (sessionKey: string | null = null) =>
    new OverlayService(
      'postgres://u:p@localhost:5432/db',
      logger,
      {
        inputs: () => ({}) as never,
        sessionKey: () => sessionKey,
        occupant: () => null,
        staticRoots: [staticRoot],
      },
      factory,
    );
  const fileInserts = () =>
    client.query.getCalls().filter((c) => /INSERT INTO overlay_files/.test(String(c.args[0])));

  beforeEach(() => {
    clock = useFakeTimers();
    staticRoot = mkdtempSync(path.join(tmpdir(), 'overlay-service-'));
    stored = [];
    down = false;
    client = { query: stub().resolves({ rows: [] }), release: stub() };
    client.query.withArgs(match(/INSERT INTO overlays /)).resolves({ rows: [overlayRow] });
    client.query.withArgs(match(/INSERT INTO overlay_files/)).callsFake((_t: string, v: unknown[]) =>
      Promise.resolve({
        rows: [{ path: v[1], content: v[2], content_type: v[3], size: v[4], etag: v[5], updated_at: AT }],
      }),
    );
    pool = {
      on: stub(),
      query: stub().callsFake((text: string) => {
        if (down) return Promise.reject(OUTAGE());
        return Promise.resolve({ rows: /FROM overlays\b/.test(text) ? stored : [] });
      }),
      connect: stub().resolves(client),
      end: stub().resolves(),
    };
    metricsPool = { on: stub(), query: stub().resolves({ rows: [] }), end: stub().resolves() };
    factory = stub<[PoolConfig], Pool>();
    factory.onFirstCall().returns(pool as unknown as Pool);
    factory.onSecondCall().returns(metricsPool as unknown as Pool);
    logger = { info: stub(), warn: stub(), error: stub(), debug: stub() } as unknown as NamespacedLogger;
  });

  afterEach(() => {
    clock.restore();
    rmSync(staticRoot, { recursive: true, force: true });
    restore();
  });

  describe('constructor', () => {
    it(`should build a two-connection pool with 3 s timeouts ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledWithExactly(factory.firstCall, {
        connectionString: 'postgres://u:p@localhost:5432/db',
        connectionTimeoutMillis: 3_000,
        statement_timeout: 3_000,
        max: 2,
      });
    });

    it(`should build a second pool for the metrics evaluator ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledTwice(factory);
    });

    it(`should handle pool errors ${TestTypes.EXTERNAL}`, () => {
      create();

      assert.calledOnceWithExactly(pool.on, 'error', match.func);
    });

    it(`should load the browser assets ${TestTypes.ORCHESTRATION}`, () => {
      expect(create().assets.runtimeJs).to.not.equal('');
    });
  });

  describe('#start', () => {
    it(`should make the store ready when the load succeeds ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();

      await service.start();

      expect(service.store.ready).to.equal(true);
    });

    it(`should leave the store not ready when the load fails ${TestTypes.ORCHESTRATION}`, async () => {
      down = true;
      const service = create();

      await service.start();

      expect(service.store.ready).to.equal(false);
    });

    it(`should not reject when the load fails ${TestTypes.ORCHESTRATION}`, async () => {
      down = true;

      await create().start();
    });

    it(`should retry the load after 2 s, then 4 s ${TestTypes.ORCHESTRATION}`, async () => {
      down = true;
      await create().start();

      await clock.tickAsync(2_000);
      await clock.tickAsync(4_000);

      const delays = (logger.warn as SinonStub).getCalls().map((c) => (c.args[1] as { retryMs: number }).retryMs);
      expect(delays).to.deep.equal([2_000, 4_000, 8_000]);
    });

    it(`should cap the retry delay at 30 s ${TestTypes.ORCHESTRATION}`, async () => {
      down = true;

      await create().start(10);

      assert.calledWith(logger.warn as SinonStub, match.string, match({ retryMs: 30_000 }));
    });

    it(`should become ready when a retry succeeds ${TestTypes.ORCHESTRATION}`, async () => {
      down = true;
      const service = create();
      await service.start();

      down = false;
      await clock.tickAsync(2_000);

      expect(service.store.ready).to.equal(true);
    });

    it(`should seed driver-tag when the store is empty ${TestTypes.ORCHESTRATION}`, async () => {
      await create().start();

      assert.calledWith(client.query, match(/INSERT INTO overlays /), ['driver-tag', 'Driver tag', null, null, null]);
    });

    it(`should seed only the template when there is no stylesheet ${TestTypes.ORCHESTRATION}`, async () => {
      await create().start();

      expect(fileInserts().map((c) => (c.args[1] as unknown[])[1])).to.deep.equal(['index.njk']);
    });

    it(`should seed wsu.style.css when a static root holds it ${TestTypes.ORCHESTRATION}`, async () => {
      mkdirSync(path.join(staticRoot, 'assets'));
      writeFileSync(path.join(staticRoot, 'assets', 'wsu.style.css'), 'b{}');

      await create().start();

      expect(fileInserts().map((c) => (c.args[1] as unknown[])[1])).to.deep.equal(['index.njk', 'wsu.style.css']);
    });

    it(`should not seed when the store already has overlays ${TestTypes.ORCHESTRATION}`, async () => {
      stored = [overlayRow];

      await create().start();

      assert.notCalled(pool.connect);
    });

    it(`should not reject when seeding fails ${TestTypes.ORCHESTRATION}`, async () => {
      pool.connect.rejects(OUTAGE());

      await create().start();
    });

    it(`should not retry the load when seeding fails ${TestTypes.ORCHESTRATION}`, async () => {
      pool.connect.rejects(OUTAGE());
      await create().start();
      const calls = pool.query.callCount;

      await clock.tickAsync(60_000);

      expect(pool.query.callCount).to.equal(calls);
    });
  });

  describe('#requireStore', () => {
    it(`should throw unavailable before the store has loaded ${TestTypes.ORCHESTRATION}`, () => {
      expect(() => create().requireStore()).to.throw().with.property('code', 'unavailable');
    });

    it(`should return the store once it has loaded ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();
      await service.start();

      expect(service.requireStore()).to.equal(service.store);
    });
  });

  describe('#claimFor', () => {
    it(`should claim unowned items for the user by id and name ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();
      const claim = stub(service.store, 'claim').resolves(2);
      const user = { id: 3, displayName: 'Ana', publicId: 'a000000000000003', groups: ['crew'] };

      const claimed = await service.claimFor(user);

      expect(claimed).to.equal(2);
      assert.calledOnceWithExactly(claim, user);
    });

    it(`should remember the user's groups snapshot before claiming ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();
      const note = stub(service.store, 'noteUser');
      const claim = stub(service.store, 'claim').resolves(0);

      await service.claimFor({ id: 3, displayName: 'Ana', publicId: 'a000000000000003', groups: ['crew'] });

      assert.calledOnceWithExactly(note, { id: 3, displayName: 'Ana', publicId: 'a000000000000003', groups: ['crew'] });
      assert.callOrder(note, claim);
    });
  });

  describe('#previews', () => {
    it(`should start with no preview sessions ${TestTypes.ORCHESTRATION}`, () => {
      expect(create().previews.size).to.equal(0);
    });
  });

  describe('metrics', () => {
    it(`should give the feed the metrics input with the live inputs ${TestTypes.ORCHESTRATION}`, () => {
      const service = create();
      const input = { exposed: [] } as never;
      stub(service.metrics, 'input').returns(input);
      // The feed's input function is what buildOverlayContext receives each version.
      const inputs = (service.feed as unknown as { inputs: () => Record<string, unknown> }).inputs;

      expect(inputs().metrics).to.equal(input);
    });

    it(`should start the metrics evaluator with the store ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();
      const start = stub(service.metrics, 'start');

      await service.start();

      assert.calledOnce(start);
    });

    it(`should start the metrics evaluator once across load retries ${TestTypes.ORCHESTRATION}`, async () => {
      down = true;
      const service = create();
      const start = stub(service.metrics, 'start');
      await service.start();

      await clock.tickAsync(2_000);

      assert.calledOnce(start);
    });

    it(`should pass pipeline changes to the metrics evaluator ${TestTypes.ORCHESTRATION}`, () => {
      const service = create();
      const notify = stub(service.metrics, 'notify');

      service.notify('camera');

      assert.calledOnceWithExactly(notify, 'camera');
    });

    it(`should stop the metrics evaluator and end its pool ${TestTypes.EXTERNAL}`, async () => {
      await create().stop();

      assert.calledOnce(metricsPool.end);
    });

    it(`should read the standings, player and camera for the metric aliases from the feed ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      const current = stub(service.feed, 'current').returns({
        context: { standings: [], player: { carIdx: 4 }, camera: { driver: { carIdx: 7 } } },
        json: '',
      } as never);
      await service.metrics.rebuild();

      assert.called(current);
    });
  });

  describe('#notify', () => {
    it(`should advance the feed version at once on a lap ${TestTypes.ORCHESTRATION}`, () => {
      const service = create();
      const before = service.feed.dataVersion;

      service.notify('lap');

      expect(service.feed.dataVersion).to.equal(before + 1);
    });

    it(`should coalesce live frames into one version within 200 ms ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();
      service.notify('lap');
      const before = service.feed.dataVersion;

      service.notify('live');
      service.notify('live');
      await clock.tickAsync(200);

      expect(service.feed.dataVersion).to.equal(before + 1);
    });
  });

  describe('#stop', () => {
    it(`should end the pool ${TestTypes.EXTERNAL}`, async () => {
      await create().stop();

      assert.calledOnce(pool.end);
    });

    it(`should cancel a pending load retry ${TestTypes.ORCHESTRATION}`, async () => {
      down = true;
      const service = create();
      await service.start();

      await service.stop();
      pool.query.resetHistory();
      await clock.tickAsync(60_000);

      assert.notCalled(pool.query);
    });

    it(`should stop the feed heartbeat ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create();
      await service.stop();
      const before = service.feed.dataVersion;

      await clock.tickAsync(5_000);

      expect(service.feed.dataVersion).to.equal(before);
    });

    it(`should resolve when ending the pool fails ${TestTypes.EXTERNAL}`, async () => {
      pool.end.rejects(new Error('Called end on pool more than once'));

      await create().stop();
    });
  });
});
