import { expect } from 'chai';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
import { OverlayService } from './overlay-service.js';
import type { OverlayMetrics } from './metrics/overlay-metrics.js';

// Contract: pg@8.23.1 `new Pool(config)`, `on('error')`, `query(text)` → `{ rows }`, `connect()` → client with `query`
// and `release`, `end()`.

const AT = '2026-12-13T12:00:00.000Z';
const OUTAGE = () =>
  Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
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

  /** The live sessions the service sees, and each user's view (Jane, id 7, in car 3 of `k`). */
  let liveKeys: string[];
  let viewOf: SinonStub;
  let inputsFor: SinonStub;
  let carsOf: SinonStub;
  const VIEW = { sessionKey: 'k', carIdx: 3 };

  const create = (sessionKey: string | null = null) => {
    liveKeys = sessionKey ? [sessionKey] : [];
    viewOf = stub().callsFake(async (userId: number) => (userId === 7 && sessionKey ? VIEW : null));
    inputsFor = stub().returns({});
    carsOf = stub().resolves([3]);
    return new OverlayService(
      'postgres://u:p@localhost:5432/db',
      logger,
      {
        inputsFor,
        liveKeys: () => liveKeys,
        playerCar: () => 0,
        occupant: () => null,
        viewOf,
        carsOf,
        staticRoots: [staticRoot],
      },
      factory,
    );
  };
  /** Every running feed and its metrics, keyed by view, key holder and owner. */
  const watchesOf = (service: OverlayService) => [
    ...(
      service as unknown as {
        watches: Map<string, { ownerId: number | null; metrics: OverlayMetrics }>;
      }
    ).watches.values(),
  ];
  /** What a feed builds its context from. */
  const inputsOf = (feed: unknown) => (feed as { inputs: () => Record<string, unknown> }).inputs();
  const fileInserts = () =>
    client.query.getCalls().filter((c) => /INSERT INTO overlay_files/.test(String(c.args[0])));

  beforeEach(() => {
    clock = useFakeTimers();
    staticRoot = mkdtempSync(path.join(tmpdir(), 'overlay-service-'));
    stored = [];
    down = false;
    client = { query: stub().resolves({ rows: [] }), release: stub() };
    client.query.withArgs(match(/INSERT INTO overlays /)).resolves({ rows: [overlayRow] });
    client.query
      .withArgs(match(/INSERT INTO overlay_files/))
      .callsFake((_t: string, v: unknown[]) =>
        Promise.resolve({
          rows: [
            {
              path: v[1],
              content: v[2],
              content_type: v[3],
              size: v[4],
              etag: v[5],
              updated_at: AT,
            },
          ],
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
    logger = {
      info: stub(),
      warn: stub(),
      error: stub(),
      debug: stub(),
    } as unknown as NamespacedLogger;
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

      const delays = (logger.warn as SinonStub)
        .getCalls()
        .map((c) => (c.args[1] as { retryMs: number }).retryMs);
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

      assert.calledWith(client.query, match(/INSERT INTO overlays /), [
        'driver-tag',
        'Driver tag',
        null,
        null,
        null,
      ]);
    });

    it(`should seed only the template when there is no stylesheet ${TestTypes.ORCHESTRATION}`, async () => {
      await create().start();

      expect(fileInserts().map((c) => (c.args[1] as unknown[])[1])).to.deep.equal(['index.njk']);
    });

    it(`should seed wsu.style.css when a static root holds it ${TestTypes.ORCHESTRATION}`, async () => {
      mkdirSync(path.join(staticRoot, 'assets'));
      writeFileSync(path.join(staticRoot, 'assets', 'wsu.style.css'), 'b{}');

      await create().start();

      expect(fileInserts().map((c) => (c.args[1] as unknown[])[1])).to.deep.equal([
        'index.njk',
        'wsu.style.css',
      ]);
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
      expect(() => create().requireStore())
        .to.throw()
        .with.property('code', 'unavailable');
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

      await service.claimFor({
        id: 3,
        displayName: 'Ana',
        publicId: 'a000000000000003',
        groups: ['crew'],
      });

      assert.calledOnceWithExactly(note, {
        id: 3,
        displayName: 'Ana',
        publicId: 'a000000000000003',
        groups: ['crew'],
      });
      assert.callOrder(note, claim);
    });
  });

  describe('#previews', () => {
    it(`should start with no preview sessions ${TestTypes.ORCHESTRATION}`, () => {
      expect(create().previews.size).to.equal(0);
    });
  });

  describe('metrics', () => {
    it(`should give a view's feed its car as the hero and its session's metrics ${TestTypes.ORCHESTRATION}`, () => {
      const service = create('k');

      const inputs = inputsOf(service.feedFor(VIEW));

      expect(inputs.heroIdx).to.equal(3);
      expect(inputs.metrics).to.have.property('get');
    });

    it(`should build a view's feed from its own car's inputs ${TestTypes.ORCHESTRATION}`, () => {
      const service = create('k');

      inputsOf(service.feedFor(VIEW));

      assert.calledWith(inputsFor, 'k', 3);
    });

    it(`should pass a session's pipeline changes to the metrics of its feeds ${TestTypes.ORCHESTRATION}`, () => {
      const service = create('k');
      service.feedFor(VIEW, 7, 1);
      const notify = stub(watchesOf(service)[0].metrics, 'notify');

      service.notify('camera', 'k');

      assert.calledOnceWithExactly(notify, 'camera');
    });

    it(`should stop every feed's metrics and end their pool ${TestTypes.EXTERNAL}`, async () => {
      const service = create('k');
      service.feedFor(VIEW, 7, 1);
      const stop = stub(watchesOf(service)[0].metrics, 'stop').resolves();

      await service.stop();

      assert.calledOnce(stop);
      assert.calledOnce(metricsPool.end);
    });

    it(`should read a feed's metric aliases from that feed, so player is the holder's car ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      const feed = service.feedFor(VIEW, 7, 1);
      const current = stub(feed, 'current').returns({
        context: { standings: [], player: { carIdx: 3 }, camera: { driver: { carIdx: 7 } } },
        json: '',
      } as never);

      await watchesOf(service)[0]
        .metrics.rebuild()
        .catch(() => undefined);

      assert.called(current);
    });

    it(`should read the owner's metrics and the holder's cars ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      stub(service.feedFor(VIEW, 7, 1), 'current').returns({
        context: { standings: [], player: { carIdx: 3 }, camera: { driver: null } },
        json: '',
      } as never);

      await watchesOf(service)[0].metrics.rebuild();

      assert.calledWith(metricsPool.query, match(/FROM metrics/), [1]);
      assert.calledWith(carsOf, 7, 'k');
    });

    it(`should keep two owners' metrics on one view apart ${TestTypes.ORCHESTRATION}`, () => {
      const service = create('k');

      const one = service.feedFor(VIEW, 7, 1);
      const two = service.feedFor(VIEW, 7, 2);

      expect(one).to.not.equal(two);
      expect(watchesOf(service).map((w) => w.ownerId)).to.deep.equal([1, 2]);
      expect(service.feedFor(VIEW, 7, 1)).to.equal(one);
    });

    it(`should reload only the changed owner's metrics ${TestTypes.ORCHESTRATION}`, () => {
      const service = create('k');
      service.feedFor(VIEW, 7, 1);
      service.feedFor(VIEW, 7, 2);
      const [one, two] = watchesOf(service).map((w) => stub(w.metrics, 'reload'));

      service.metricsChanged(1);

      assert.calledOnce(one);
      assert.notCalled(two);
    });

    it(`should stop a feed nobody read for ten minutes ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      const feed = service.feedFor(VIEW, 7, 1);
      const stop = stub(watchesOf(service)[0].metrics, 'stop').resolves();

      await clock.tickAsync(10 * 60_000 + 1_000);

      assert.calledOnce(stop);
      expect(service.feedFor(VIEW, 7, 1)).to.not.equal(feed);
    });

    it(`should keep a feed that is read ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      const feed = service.feedFor(VIEW, 7, 1);

      for (let i = 0; i < 3; i++) {
        await clock.tickAsync(5 * 60_000);
        service.feedFor(VIEW, 7, 1);
      }

      expect(service.feedFor(VIEW, 7, 1)).to.equal(feed);
    });
  });

  describe('#metricsList', () => {
    const row = (id: number, slug: string, userId: number | null) => ({
      id: String(id),
      name: slug,
      description: null,
      definition: {},
      builtin: userId === null,
      slug,
      user_id: userId,
      created_at: new Date(AT),
      updated_at: new Date(AT),
    });

    it(`should list the built-ins and the owner's metrics ${TestTypes.EXTERNAL}`, async () => {
      metricsPool.query.resolves({ rows: [row(1, 'best_lap', null), row(2, 'mine', 7)] });

      const list = await create().metricsList(7);

      expect(list.map((m) => m.slug)).to.deep.equal(['best_lap', 'mine']);
      assert.calledOnceWithExactly(metricsPool.query, match(/FROM metrics/), [7]);
    });

    it(`should reuse the list for a while ${TestTypes.EXTERNAL}`, async () => {
      const service = create();

      await service.metricsList(7);
      await service.metricsList(7);

      assert.calledOnce(metricsPool.query);
    });

    it(`should read the list again once the owner saved a metric ${TestTypes.EXTERNAL}`, async () => {
      const service = create();
      await service.metricsList(7);

      service.metricsChanged(7);
      await service.metricsList(7);

      assert.calledTwice(metricsPool.query);
    });

    it(`should answer no metrics when the database cannot be read ${TestTypes.EXTERNAL}`, async () => {
      metricsPool.query.rejects(OUTAGE());

      expect(await create().metricsList(7)).to.deep.equal([]);
    });
  });

  describe('#notify', () => {
    it(`should advance a live view's feed version at once on a lap ${TestTypes.ORCHESTRATION}`, () => {
      const service = create('k');
      const feed = service.feedFor(VIEW);
      const before = feed.dataVersion;

      service.notify('lap', 'k');

      expect(feed.dataVersion).to.equal(before + 1);
    });

    it(`should coalesce live frames into one version within 200 ms ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      const feed = service.feedFor(VIEW);
      service.notify('lap', 'k');
      const before = feed.dataVersion;

      service.notify('live', 'k');
      service.notify('live', 'k');
      await clock.tickAsync(200);

      expect(feed.dataVersion).to.equal(before + 1);
    });

    it(`should drop the feeds of a session that closed ${TestTypes.ORCHESTRATION}`, () => {
      const service = create('k');
      const feed = service.feedFor(VIEW);
      liveKeys = [];

      service.notify('lap');

      expect(service.feedFor(VIEW)).to.not.equal(feed);
    });
  });

  describe('#liveFeed', () => {
    it(`should give a user the feed of their live session and car ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');

      expect(await service.liveFeed(7)).to.equal(service.feedFor(VIEW, 7));
    });

    it(`should give the overlay owner's metrics with the key holder's feed ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');

      expect(await service.liveFeed(7, 1)).to.equal(service.feedFor(VIEW, 7, 1));
      expect(await service.liveFeed(7, 1)).to.not.equal(service.feedFor(VIEW, 7, 2));
    });

    it(`should give a user with no live session no feed (sample data) ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await create('k').liveFeed(9)).to.equal(null);
    });

    it(`should give no feed without a user ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await create('k').liveFeed(null)).to.equal(null);
    });

    it(`should give no feed for a session that is no longer live ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      liveKeys = [];

      expect(await service.liveFeed(7)).to.equal(null);
    });

    it(`should reuse a user's view for a second ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');

      await service.liveFeed(7);
      await service.liveFeed(7);
      await clock.tickAsync(1_000);
      await service.liveFeed(7);

      assert.calledTwice(viewOf);
    });

    it(`should give no feed when the membership cannot answer ${TestTypes.ORCHESTRATION}`, async () => {
      const service = create('k');
      viewOf.rejects(new Error('ECONNREFUSED'));

      expect(await service.liveFeed(7)).to.equal(null);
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
      const service = create('k');
      const feed = service.feedFor(VIEW);
      await service.stop();
      const before = feed.dataVersion;

      await clock.tickAsync(5_000);

      expect(feed.dataVersion).to.equal(before);
    });

    it(`should resolve when ending the pool fails ${TestTypes.EXTERNAL}`, async () => {
      pool.end.rejects(new Error('Called end on pool more than once'));

      await create().stop();
    });
  });
});
