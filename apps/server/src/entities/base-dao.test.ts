import { expect } from 'chai';
import { SqlConnectionError, SqlQueryError } from '@prisma/orm-family-sql/errors';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { Db } from '../prisma/db.js';
import { BaseDao, type RowOf } from './base-dao.js';

type UsersCollection = Db['orm']['public']['Users'];
type UserRow = RowOf<UsersCollection>;

/** BaseDao is abstract; this is the least a subclass can be. */
class TestDao extends BaseDao<UsersCollection> {
  protected get collection(): UsersCollection {
    return this.db.orm.public.Users;
  }
}

const ROW: UserRow = {
  id: 7,
  sub: 'a1b2c3d4-authentik-subject',
  displayName: 'Jane Racer',
  iracing_id: '123456',
  iracingName: null,
  discordId: null,
  discordName: null,
  iracingPendingId: null,
  iracingPendingName: null,
  iracingPendingReason: null,
  publicId: '0123456789abcdef',
  groups: [],
  chosenName: null,
  preferences: {},
  lastWebUse: null,
  createdAt: new Date('2026-11-01T10:00:00.000Z'),
  updatedAt: new Date('2026-11-01T10:00:00.000Z'),
};

const CONNECTION_LOST = new SqlConnectionError('Connection terminated unexpectedly', {
  transient: true,
});

const UNIQUE_VIOLATION = new SqlQueryError(
  'duplicate key value violates unique constraint "users_sub_key"',
  {
    sqlState: '23505',
    constraint: 'users_sub_key',
    table: 'users',
    detail: 'Key (sub)=(a1b2c3d4-authentik-subject) already exists.',
  },
);

/** Resolves to what the promise rejected with, failing the test if it resolved. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.fail('expected the promise to reject'),
    (err: unknown) => err,
  );
}

// Contract: @prisma/orm-postgres 8.0.0-rc.28 collection API (`all`, `first`, `create`, `where().update/delete`) and
// the driver-normalized SqlQueryError / SqlConnectionError from @prisma/orm-family-sql/errors.
describe('BaseDao', () => {
  let all: SinonStub;
  let first: SinonStub;
  let create: SinonStub;
  let where: SinonStub;
  let update: SinonStub;
  let remove: SinonStub;
  let dao: TestDao;

  beforeEach(() => {
    all = stub();
    first = stub();
    create = stub();
    update = stub();
    remove = stub();
    where = stub().returns({ update, delete: remove });
    const db = { orm: { public: { Users: { all, first, create, where } } } } as unknown as Db;
    dao = TestDao.createInstance(db);
  });

  afterEach(() => {
    restore();
  });

  describe('.createInstance', () => {
    it(`should return an instance of the subclass it is called on ${TestTypes.UNIT}`, () => {
      expect(dao).to.be.an.instanceOf(TestDao);
    });
  });

  describe('#findAll', () => {
    it(`should return every row the collection holds ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([ROW]);

      expect(await dao.findAll()).to.deep.equal([ROW]);
    });

    it(`should return an empty array when the table is empty ${TestTypes.EXTERNAL}`, async () => {
      all.resolves([]);

      expect(await dao.findAll()).to.deep.equal([]);
    });

    it(`should reject with the driver error when the connection drops ${TestTypes.EXTERNAL}`, async () => {
      all.rejects(CONNECTION_LOST);

      expect(await rejectionOf(dao.findAll())).to.equal(CONNECTION_LOST);
    });
  });

  describe('#findById', () => {
    it(`should look the row up by id ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(ROW);

      await dao.findById(7);

      assert.calledOnceWithExactly(first, { id: 7 });
    });

    it(`should return the row when one has the id ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(ROW);

      expect(await dao.findById(7)).to.equal(ROW);
    });

    it(`should return null when no row has the id ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(null);

      expect(await dao.findById(99)).to.equal(null);
    });

    it(`should reject with the driver error when the connection drops ${TestTypes.EXTERNAL}`, async () => {
      first.rejects(CONNECTION_LOST);

      expect(await rejectionOf(dao.findById(7))).to.equal(CONNECTION_LOST);
    });
  });

  describe('#create', () => {
    const data = { sub: ROW.sub, displayName: ROW.displayName, publicId: ROW.publicId };

    it(`should pass the data to the collection unchanged ${TestTypes.EXTERNAL}`, async () => {
      create.resolves(ROW);

      await dao.create(data);

      assert.calledOnceWithExactly(create, data);
    });

    it(`should return the created row ${TestTypes.EXTERNAL}`, async () => {
      create.resolves(ROW);

      expect(await dao.create(data)).to.equal(ROW);
    });

    it(`should reject with the unique violation when the row already exists ${TestTypes.EXTERNAL}`, async () => {
      create.rejects(UNIQUE_VIOLATION);

      expect(await rejectionOf(dao.create(data))).to.equal(UNIQUE_VIOLATION);
    });
  });

  describe('#update', () => {
    it(`should scope the update to the id ${TestTypes.EXTERNAL}`, async () => {
      update.resolves(ROW);

      await dao.update(7, { displayName: 'Renamed' });

      assert.calledOnceWithExactly(where, { id: 7 });
    });

    it(`should pass the changes to the update unchanged ${TestTypes.EXTERNAL}`, async () => {
      update.resolves(ROW);

      await dao.update(7, { displayName: 'Renamed' });

      assert.calledOnceWithExactly(update, { displayName: 'Renamed' });
    });

    it(`should return the updated row ${TestTypes.EXTERNAL}`, async () => {
      const updated = { ...ROW, displayName: 'Renamed' };
      update.resolves(updated);

      expect(await dao.update(7, { displayName: 'Renamed' })).to.equal(updated);
    });

    it(`should return null when no row has the id ${TestTypes.EXTERNAL}`, async () => {
      update.resolves(null);

      expect(await dao.update(99, { displayName: 'Renamed' })).to.equal(null);
    });

    it(`should reject with the unique violation when the change collides with another row ${TestTypes.EXTERNAL}`, async () => {
      update.rejects(UNIQUE_VIOLATION);

      expect(await rejectionOf(dao.update(7, { sub: 'taken' }))).to.equal(UNIQUE_VIOLATION);
    });
  });

  describe('#delete', () => {
    it(`should scope the delete to the id ${TestTypes.EXTERNAL}`, async () => {
      remove.resolves(ROW);

      await dao.delete(7);

      assert.calledOnceWithExactly(where, { id: 7 });
      assert.calledOnceWithExactly(remove);
    });

    it(`should return the deleted row ${TestTypes.EXTERNAL}`, async () => {
      remove.resolves(ROW);

      expect(await dao.delete(7)).to.equal(ROW);
    });

    it(`should return null when no row has the id ${TestTypes.EXTERNAL}`, async () => {
      remove.resolves(null);

      expect(await dao.delete(99)).to.equal(null);
    });

    it(`should reject with the driver error when the connection drops ${TestTypes.EXTERNAL}`, async () => {
      remove.rejects(CONNECTION_LOST);

      expect(await rejectionOf(dao.delete(7))).to.equal(CONNECTION_LOST);
    });
  });
});
