import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { Db } from '../prisma/db.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { UserDao, type User } from './users.dao.js';

const EXISTING_USER: User = {
  id: 7,
  sub: 'a1b2c3d4-authentik-subject',
  displayName: 'Jane Racer',
  iracing_id: '123456',
  createdAt: new Date('2026-11-01T10:00:00.000Z'),
  updatedAt: new Date('2026-11-01T10:00:00.000Z'),
};

const CREATED_USER: User = {
  id: 8,
  sub: 'e5f6a7b8-authentik-subject',
  displayName: 'New Driver',
  iracing_id: null,
  createdAt: new Date('2026-12-12T09:30:00.000Z'),
  updatedAt: new Date('2026-12-12T09:30:00.000Z'),
};

// Contract: @prisma/orm-postgres 8.0.0-rc.28 collection API (`first`, `upsert`).
describe('UserDao', () => {
  let first: SinonStub;
  let upsert: SinonStub;
  let dao: UserDao;

  beforeEach(() => {
    first = stub();
    upsert = stub();
    const db = { orm: { public: { Users: { first, upsert } } } } as unknown as Db;
    dao = UserDao.createInstance(db);
  });

  afterEach(() => {
    restore();
  });

  describe('#findOrCreateBySub', () => {
    it(`should look the user up by their subject ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(EXISTING_USER);

      await dao.findOrCreateBySub(EXISTING_USER.sub, 'Ignored Name');

      assert.calledOnceWithExactly(first, { sub: EXISTING_USER.sub });
    });

    it(`should return the existing user when one has the subject ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(EXISTING_USER);

      const user = await dao.findOrCreateBySub(EXISTING_USER.sub, 'Ignored Name');

      expect(user).to.equal(EXISTING_USER);
    });

    it(`should not write when a user already has the subject ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(EXISTING_USER);

      await dao.findOrCreateBySub(EXISTING_USER.sub, 'Ignored Name');

      assert.notCalled(upsert);
    });

    it(`should upsert on the subject without changing an existing row when none is found ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(null);
      upsert.resolves(CREATED_USER);

      await dao.findOrCreateBySub(CREATED_USER.sub, CREATED_USER.displayName);

      assert.calledOnceWithExactly(upsert, {
        create: { sub: CREATED_USER.sub, displayName: CREATED_USER.displayName },
        update: {},
        conflictOn: { sub: CREATED_USER.sub },
      });
    });

    it(`should return the upserted user when none is found ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(null);
      upsert.resolves(CREATED_USER);

      const user = await dao.findOrCreateBySub(CREATED_USER.sub, CREATED_USER.displayName);

      expect(user).to.equal(CREATED_USER);
    });

    it(`should reject without writing when the lookup fails ${TestTypes.EXTERNAL}`, async () => {
      const failure = new Error('connect ECONNREFUSED 127.0.0.1:5432');
      first.rejects(failure);

      const result = await dao
        .findOrCreateBySub(CREATED_USER.sub, CREATED_USER.displayName)
        .catch((err) => err);

      expect(result).to.equal(failure);
      assert.notCalled(upsert);
    });

    it(`should reject when the upsert fails ${TestTypes.EXTERNAL}`, async () => {
      const failure = new Error('canceling statement due to statement timeout');
      first.resolves(null);
      upsert.rejects(failure);

      const result = await dao
        .findOrCreateBySub(CREATED_USER.sub, CREATED_USER.displayName)
        .catch((err) => err);

      expect(result).to.equal(failure);
    });
  });
});
