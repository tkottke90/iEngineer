import { expect } from 'chai';
import sinon from 'sinon';
import type { Redis } from 'ioredis';
import { TestTypes } from '../../test/helpers/test-types.js';
import { fakeRedis } from '../../test/helpers/fake-redis.js';
import { CheckpointStore, type CarCheckpointEntry } from './checkpoint-store.js';

const entry: CarCheckpointEntry = {
  occupant: { id: '1', name: 'Ann', startedAt: 1000, midStint: false },
  exit: { at: 900, lap: 3 },
  stint: { stintNo: 2, driverId: '1', startedAt: 900, startLap: 3 },
  lastStintNo: 2,
  onPit: false,
};

describe('CheckpointStore', () => {
  it(`round-trips the session identity and clears it ${TestTypes.EXTERNAL}`, async () => {
    const r = fakeRedis();
    const s = new CheckpointStore(r);
    await s.saveIdentity({ base: '77', sessionNum: 2, key: '77:2' }, 5000);
    expect(await s.loadIdentity(6000)).to.include({ base: '77', sessionNum: 2, key: '77:2' });
    await s.clearIdentity();
    expect(await s.loadIdentity(6000)).to.equal(null);
  });

  it(`ignores an identity from a session that is long over, and garbage ${TestTypes.EXTERNAL}`, async () => {
    const r = fakeRedis();
    const s = new CheckpointStore(r);
    await s.saveIdentity({ base: '77', sessionNum: 0, key: '77:0' }, 0);
    expect(await s.loadIdentity(25 * 3600 * 1000)).to.equal(null);
    r.kv.set('hub:session-identity', '{nope');
    expect(await s.loadIdentity()).to.equal(null);
    r.kv.set('hub:session-identity', JSON.stringify({ base: 5, key: 'x' }));
    expect(await s.loadIdentity()).to.equal(null);
  });

  describe('#loadIdentity validation', () => {
    const NOW = 10 * 24 * 3600 * 1000;
    const MINUTES_5 = 5 * 60 * 1000;
    const DAY = 24 * 3600 * 1000;
    const valid = { base: '77', sessionNum: 2, key: '77:2', savedAt: NOW };

    /** A store whose identity key holds `value` as JSON. */
    function storeWith(value: unknown, logger?: { debug: sinon.SinonStub }) {
      const r = fakeRedis();
      r.kv.set('hub:session-identity', JSON.stringify(value));
      return new CheckpointStore(r, 'hub', logger as never);
    }

    it(`should reject an identity without savedAt ${TestTypes.EXTERNAL}`, async () => {
      const { savedAt: _omit, ...noSavedAt } = valid;

      expect(await storeWith(noSavedAt).loadIdentity(NOW)).to.equal(null);
    });

    it(`should reject an identity whose savedAt is a numeric string ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, savedAt: String(NOW) }).loadIdentity(NOW)).to.equal(null);
    });

    it(`should reject an identity saved 5 minutes and 1 ms in the future ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, savedAt: NOW + MINUTES_5 + 1 }).loadIdentity(NOW)).to.equal(null);
    });

    it(`should accept an identity saved exactly 5 minutes in the future ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, savedAt: NOW + MINUTES_5 }).loadIdentity(NOW)).to.deep.equal({
        ...valid,
        savedAt: NOW + MINUTES_5,
      });
    });

    it(`should accept an identity saved exactly 24 hours ago ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, savedAt: NOW - DAY }).loadIdentity(NOW)).to.deep.equal({
        ...valid,
        savedAt: NOW - DAY,
      });
    });

    it(`should reject an identity whose key is not base:sessionNum ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, key: '77:3' }).loadIdentity(NOW)).to.equal(null);
    });

    it(`should reject an identity with a negative session number ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, sessionNum: -1, key: '77:-1' }).loadIdentity(NOW)).to.equal(null);
    });

    it(`should reject an identity whose session number is not an integer ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, sessionNum: 1.5, key: '77:1.5' }).loadIdentity(NOW)).to.equal(null);
    });

    it(`should reject an identity with an empty base ${TestTypes.EXTERNAL}`, async () => {
      expect(await storeWith({ ...valid, base: '', key: ':2' }).loadIdentity(NOW)).to.equal(null);
    });

    it(`should log why it ignored an invalid identity ${TestTypes.EXTERNAL}`, async () => {
      const logger = { debug: sinon.stub() };

      await storeWith({ ...valid, key: '77:3' }, logger).loadIdentity(NOW);

      sinon.assert.calledOnceWithExactly(logger.debug, 'Ignoring session checkpoint', {
        reason: 'invalid',
        issues: ['key is not base:sessionNum'],
      });
    });

    it(`should log why it ignored an identity over a day old ${TestTypes.EXTERNAL}`, async () => {
      const logger = { debug: sinon.stub() };

      await storeWith({ ...valid, savedAt: NOW - DAY - 1 }, logger).loadIdentity(NOW);

      sinon.assert.calledOnceWithExactly(logger.debug, 'Ignoring session checkpoint', {
        reason: 'too_old',
        savedAt: NOW - DAY - 1,
        ageMs: DAY + 1,
      });
    });

    it(`should log why it ignored an identity from the future ${TestTypes.EXTERNAL}`, async () => {
      const logger = { debug: sinon.stub() };

      await storeWith({ ...valid, savedAt: NOW + MINUTES_5 + 1 }, logger).loadIdentity(NOW);

      sinon.assert.calledOnceWithExactly(logger.debug, 'Ignoring session checkpoint', {
        reason: 'in_future',
        savedAt: NOW + MINUTES_5 + 1,
        ageMs: -(MINUTES_5 + 1),
      });
    });

    it(`should log nothing when there is no identity ${TestTypes.EXTERNAL}`, async () => {
      const logger = { debug: sinon.stub() };
      const s = new CheckpointStore(fakeRedis(), 'hub', logger as never);

      expect(await s.loadIdentity(NOW)).to.equal(null);
      sinon.assert.notCalled(logger.debug);
    });
  });

  it(`round-trips car state, skips bad fields and sets a TTL once the session ends ${TestTypes.EXTERNAL}`, async () => {
    const r = fakeRedis();
    const s = new CheckpointStore(r);
    await s.saveCars('77:0', new Map([[3, entry]]));
    r.hashes.get('hub:car-state:77:0').junk = 'not json';
    r.hashes.get('hub:car-state:77:0')['x'] = JSON.stringify(entry);
    const back = await s.loadCars('77:0');
    expect([...back.keys()]).to.deep.equal([3]);
    expect(back.get(3)).to.deep.equal(entry);
    await s.expireCars('77:0');
    expect(r.ttl.get('hub:car-state:77:0')).to.equal(24 * 3600);
  });

  describe('key prefix', () => {
    // Contract: ioredis 5 (set, get, del, hset with a field object, hgetall, expire).
    let redis: {
      set: sinon.SinonStub;
      get: sinon.SinonStub;
      del: sinon.SinonStub;
      hset: sinon.SinonStub;
      hgetall: sinon.SinonStub;
      expire: sinon.SinonStub;
    };

    beforeEach(() => {
      redis = {
        set: sinon.stub().resolves('OK'),
        get: sinon.stub().resolves(null),
        del: sinon.stub().resolves(1),
        hset: sinon.stub().resolves(1),
        hgetall: sinon.stub().resolves({}),
        expire: sinon.stub().resolves(1),
      };
    });

    afterEach(() => sinon.restore());

    const store = (prefix?: string) => new CheckpointStore(redis as unknown as Redis, prefix);

    it(`should use the hub's keys when no prefix is given ${TestTypes.EXTERNAL}`, async () => {
      const s = store();
      await s.saveIdentity({ base: '77', sessionNum: 2, key: '77:2' }, 5000);
      await s.saveCars('77:2', new Map([[3, entry]]));
      sinon.assert.calledOnceWithExactly(
        redis.set,
        'hub:session-identity',
        JSON.stringify({ base: '77', sessionNum: 2, key: '77:2', savedAt: 5000 }),
      );
      sinon.assert.calledOnceWithExactly(redis.hset, 'hub:car-state:77:2', {
        '3': JSON.stringify(entry),
      });
    });

    it(`should save the identity under the custom prefix ${TestTypes.EXTERNAL}`, async () => {
      await store('srv').saveIdentity({ base: '77', sessionNum: 2, key: '77:2' }, 5000);
      sinon.assert.calledOnceWithExactly(
        redis.set,
        'srv:session-identity',
        JSON.stringify({ base: '77', sessionNum: 2, key: '77:2', savedAt: 5000 }),
      );
    });

    it(`should load the identity from the custom prefix ${TestTypes.EXTERNAL}`, async () => {
      redis.get.resolves(JSON.stringify({ base: '77', sessionNum: 2, key: '77:2', savedAt: 5000 }));
      const id = await store('srv').loadIdentity(6000);
      sinon.assert.calledOnceWithExactly(redis.get, 'srv:session-identity');
      expect(id).to.deep.equal({ base: '77', sessionNum: 2, key: '77:2', savedAt: 5000 });
    });

    it(`should clear the identity under the custom prefix ${TestTypes.EXTERNAL}`, async () => {
      await store('srv').clearIdentity();
      sinon.assert.calledOnceWithExactly(redis.del, 'srv:session-identity');
    });

    it(`should save car state under the custom prefix ${TestTypes.EXTERNAL}`, async () => {
      await store('srv').saveCars('77:0', new Map([[3, entry]]));
      sinon.assert.calledOnceWithExactly(redis.hset, 'srv:car-state:77:0', {
        '3': JSON.stringify(entry),
      });
    });

    it(`should write nothing when there is no car state to save ${TestTypes.EXTERNAL}`, async () => {
      await store('srv').saveCars('77:0', new Map());
      sinon.assert.notCalled(redis.hset);
    });

    it(`should load car state from the custom prefix ${TestTypes.EXTERNAL}`, async () => {
      redis.hgetall.resolves({ '3': JSON.stringify(entry) });
      const back = await store('srv').loadCars('77:0');
      sinon.assert.calledOnceWithExactly(redis.hgetall, 'srv:car-state:77:0');
      expect(back.get(3)).to.deep.equal(entry);
    });

    it(`should expire car state under the custom prefix ${TestTypes.EXTERNAL}`, async () => {
      await store('srv').expireCars('77:0');
      sinon.assert.calledOnceWithExactly(redis.expire, 'srv:car-state:77:0', 24 * 3600);
    });

    it(`should keep prefixes apart when two stores share one Redis ${TestTypes.EXTERNAL}`, async () => {
      const r = fakeRedis();
      const hub = new CheckpointStore(r);
      const srv = new CheckpointStore(r, 'srv');
      await hub.saveIdentity({ base: '1', sessionNum: 0, key: '1:0' }, 5000);
      await srv.saveCars('1:0', new Map([[3, entry]]));
      expect(await srv.loadIdentity(6000)).to.equal(null);
      expect([...(await hub.loadCars('1:0')).keys()]).to.deep.equal([]);
      expect([...(await srv.loadCars('1:0')).keys()]).to.deep.equal([3]);
    });
  });
});
