import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { Db } from '../prisma/db.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { UserSessionsDao } from './user-sessions.dao.js';

const row = (source: string, carIdx: number | null) => ({
  userId: 7,
  sessionKey: '77:0',
  source,
  carIdx,
  createdAt: new Date(0),
});

// Contract: @prisma/orm-postgres 8.0.0-rc.28 collection API (`where().all()`).
describe('UserSessionsDao', () => {
  let where: SinonStub;
  let all: SinonStub;
  let dao: UserSessionsDao;

  beforeEach(() => {
    all = stub().resolves([]);
    where = stub().returns({ all });
    dao = UserSessionsDao.createInstance({
      orm: { public: { UserSessions: { where } } },
    } as unknown as Db);
  });

  afterEach(() => restore());

  describe('#carsFor', () => {
    it(`should look the bindings up by user and session ${TestTypes.EXTERNAL}`, async () => {
      await dao.carsFor(7, '77:0');
      assert.calledOnceWithExactly(where, { userId: 7, sessionKey: '77:0' });
    });

    it(`should answer null when the user is not bound to the session ${TestTypes.EXTERNAL}`, async () => {
      expect(await dao.carsFor(7, '77:0')).to.equal(null);
    });

    it(`should answer each car once across both bindings ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([row('client', 3), row('iracing_id', 3)]);
      expect(await dao.carsFor(7, '77:0')).to.deep.equal([3]);
    });

    it(`should answer no cars for a binding without one ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([row('client', null)]);
      expect(await dao.carsFor(7, '77:0')).to.deep.equal([]);
    });
  });
});
