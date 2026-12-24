import { expect } from 'chai';
import { SqlConnectionError } from '@prisma/orm-family-sql/errors';
import { assert, restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import type { Db } from '../prisma/db.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { ClientDao, type ClientRow } from './clients.dao.js';

const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
const ROW: ClientRow = {
  clientId: CLIENT,
  userId: 7,
  registeredAt: new Date('2026-12-16T12:00:00.000Z'),
  redisPasswordHash: null,
  lastSeenAt: null,
  clientVersion: null,
};

// Contract: @prisma/orm-postgres 8.0.0-rc.28 collection API (`all`, `upsert`, `where().delete()`) and the
// driver-normalized errors from @prisma/orm-family-sql/errors.
describe('ClientDao', () => {
  let all: SinonStub;
  let upsert: SinonStub;
  let where: SinonStub;
  let remove: SinonStub;
  let dao: ClientDao;

  beforeEach(() => {
    all = stub();
    upsert = stub();
    remove = stub();
    where = stub().returns({ delete: remove });
    const db = { orm: { public: { Clients: { all, upsert, where } } } } as unknown as Db;
    dao = ClientDao.createInstance(db);
  });

  afterEach(() => restore());

  describe('#findAll', () => {
    it(`should return every registered client ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([ROW]);
      expect(await dao.findAll()).to.deep.equal([ROW]);
    });
  });

  describe('#register', () => {
    it(`should upsert on the client id, moving it to the user ${TestTypes.EXTERNAL}`, async () => {
      const clock = useFakeTimers(new Date('2026-12-16T12:00:00.000Z'));
      upsert.resolves(ROW);
      expect(await dao.register(CLIENT, 7, 'ab12', '1.3.0')).to.equal(ROW);
      assert.calledOnceWithExactly(upsert, {
        create: {
          clientId: CLIENT,
          userId: 7,
          registeredAt: new Date('2026-12-16T12:00:00.000Z'),
          redisPasswordHash: 'ab12',
          clientVersion: '1.3.0',
        },
        update: {
          userId: 7,
          registeredAt: new Date('2026-12-16T12:00:00.000Z'),
          redisPasswordHash: 'ab12',
          clientVersion: '1.3.0',
        },
        conflictOn: { clientId: CLIENT },
      });
      clock.restore();
    });

    it(`should store null when no version is given, in the create and the update ${TestTypes.EXTERNAL}`, async () => {
      upsert.resolves(ROW);
      await dao.register(CLIENT, 7);
      const args = upsert.firstCall.args[0] as {
        create: { clientVersion: unknown };
        update: { clientVersion: unknown };
      };
      expect(args.create.clientVersion).to.equal(null);
      expect(args.update.clientVersion).to.equal(null);
    });

    it(`should pass a connection failure on ${TestTypes.EXTERNAL}`, async () => {
      const failure = new SqlConnectionError('connect ECONNREFUSED 127.0.0.1:5432', {
        transient: true,
      });
      upsert.rejects(failure);
      expect(await dao.register(CLIENT, 7).catch((err: unknown) => err)).to.equal(failure);
    });
  });

  describe('#findByUser', () => {
    it(`should read the user's clients, newest registration first ${TestTypes.EXTERNAL}`, async () => {
      const ordered = { all: stub().resolves([ROW]) };
      const orderBy = stub().returns(ordered);
      where.returns({ orderBy });
      const eq = stub().returns('user = 7');

      expect(await dao.findByUser(7)).to.deep.equal([ROW]);

      expect(where.firstCall.args[0]({ userId: { eq } })).to.equal('user = 7');
      assert.calledOnceWithExactly(eq, 7);
      const [byRegistered, byId] = orderBy.firstCall.args[0] as ((c: unknown) => unknown)[];
      expect(byRegistered({ registeredAt: { desc: () => 'registered desc' } })).to.equal(
        'registered desc',
      );
      expect(byId({ clientId: { asc: () => 'id asc' } })).to.equal('id asc');
    });
  });

  describe('#touchLastSeen', () => {
    it(`should set the time on every client named, in one statement ${TestTypes.EXTERNAL}`, async () => {
      const updateAll = stub().resolves([]);
      where.returns({ updateAll });
      const inList = stub().returns('id in list');
      const at = new Date('2026-12-18T21:00:00.000Z');

      await dao.touchLastSeen([CLIENT, 'other'], at);

      expect(where.firstCall.args[0]({ clientId: { in: inList } })).to.equal('id in list');
      assert.calledOnceWithExactly(inList, [CLIENT, 'other']);
      assert.calledOnceWithExactly(updateAll, { lastSeenAt: at });
    });

    it(`should run nothing for no clients ${TestTypes.EXTERNAL}`, async () => {
      await dao.touchLastSeen([], new Date());

      assert.notCalled(where);
    });
  });

  describe('#clearRedisPasswordHashes', () => {
    it(`should null the hash of every client that has one, in one statement ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([ROW, { ...ROW, clientId: 'other', redisPasswordHash: 'ab12' }]);
      const updateAll = stub().resolves([]);
      where.returns({ updateAll });
      const inList = stub().returns('id in list');

      expect(await dao.clearRedisPasswordHashes()).to.equal(1);

      expect(where.firstCall.args[0]({ clientId: { in: inList } })).to.equal('id in list');
      assert.calledOnceWithExactly(inList, ['other']);
      assert.calledOnceWithExactly(updateAll, { redisPasswordHash: null });
    });

    it(`should run nothing when no client has a hash ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([ROW]);
      expect(await dao.clearRedisPasswordHashes()).to.equal(0);
      assert.notCalled(where);
    });
  });

  describe('#findAllWithHashes', () => {
    it(`should answer only the clients with a Redis password hash ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([ROW, { ...ROW, clientId: 'other', redisPasswordHash: 'ab12' }]);
      expect(await dao.findAllWithHashes()).to.deep.equal([{ clientId: 'other', hash: 'ab12' }]);
    });
  });

  describe('#removeOwned', () => {
    it(`should delete only the row the user owns ${TestTypes.EXTERNAL}`, async () => {
      remove.resolves(ROW);
      await dao.removeOwned(CLIENT, 7);
      assert.calledOnceWithExactly(where, { clientId: CLIENT, userId: 7 });
    });

    it(`should answer true when a row was removed ${TestTypes.EXTERNAL}`, async () => {
      remove.resolves(ROW);
      expect(await dao.removeOwned(CLIENT, 7)).to.equal(true);
    });

    it(`should answer false when the user owns no such client ${TestTypes.EXTERNAL}`, async () => {
      remove.resolves(null);
      expect(await dao.removeOwned(CLIENT, 9)).to.equal(false);
    });
  });
});
