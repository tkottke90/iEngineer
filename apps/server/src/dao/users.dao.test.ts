import { expect } from 'chai';
import { SqlConnectionError, SqlQueryError } from '@prisma/orm-family-sql/errors';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { Db } from '../prisma/db.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { UserDao, type User } from './users.dao.js';

const EXISTING_USER: User = {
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

const CREATED_USER: User = {
  id: 8,
  sub: 'e5f6a7b8-authentik-subject',
  displayName: 'New Driver',
  iracing_id: null,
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
  createdAt: new Date('2026-12-12T09:30:00.000Z'),
  updatedAt: new Date('2026-12-12T09:30:00.000Z'),
};

// Contract: @prisma/orm-postgres 8.0.0-rc.28 collection API (`first`, `upsert`) and the driver-normalized errors from
// @prisma/orm-family-sql/errors.
describe('UserDao', () => {
  let first: SinonStub;
  let upsert: SinonStub;
  let where: SinonStub;
  let update: SinonStub;
  let dao: UserDao;

  beforeEach(() => {
    first = stub();
    upsert = stub();
    update = stub();
    where = stub().returns({ update });
    const db = { orm: { public: { Users: { first, upsert, where } } } } as unknown as Db;
    dao = UserDao.createInstance(db);
  });

  afterEach(() => {
    restore();
  });

  describe('#findBySub', () => {
    it(`should look the user up by their subject ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(EXISTING_USER);

      await dao.findBySub(EXISTING_USER.sub);

      assert.calledOnceWithExactly(first, { sub: EXISTING_USER.sub });
    });

    it(`should return the user when one has the subject ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(EXISTING_USER);

      expect(await dao.findBySub(EXISTING_USER.sub)).to.equal(EXISTING_USER);
    });

    it(`should return null when no user has the subject ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(null);

      expect(await dao.findBySub('unknown-subject')).to.equal(null);
    });

    it(`should reject with the driver error when the connection drops ${TestTypes.EXTERNAL}`, async () => {
      const failure = new SqlConnectionError('Connection terminated unexpectedly', {
        transient: true,
      });
      first.rejects(failure);

      const result = await dao.findBySub(EXISTING_USER.sub).catch((err) => err);

      expect(result).to.equal(failure);
    });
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
        create: {
          sub: CREATED_USER.sub,
          displayName: CREATED_USER.displayName,
          publicId: '9cb82bfb60f4311a',
        },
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
      const failure = new SqlConnectionError('connect ECONNREFUSED 127.0.0.1:5432', {
        transient: true,
      });
      first.rejects(failure);

      const result = await dao
        .findOrCreateBySub(CREATED_USER.sub, CREATED_USER.displayName)
        .catch((err) => err);

      expect(result).to.equal(failure);
      assert.notCalled(upsert);
    });

    it(`should reject when the upsert fails ${TestTypes.EXTERNAL}`, async () => {
      const failure = new SqlQueryError('canceling statement due to statement timeout', {
        sqlState: '57014',
      });
      first.resolves(null);
      upsert.rejects(failure);

      const result = await dao
        .findOrCreateBySub(CREATED_USER.sub, CREATED_USER.displayName)
        .catch((err) => err);

      expect(result).to.equal(failure);
    });
  });

  describe('#setGroups', () => {
    it(`should update the user's groups by id ${TestTypes.EXTERNAL}`, async () => {
      update.resolves({ ...EXISTING_USER, groups: ['crew'] });

      await dao.setGroups(EXISTING_USER.id, ['crew']);

      assert.calledOnceWithExactly(where, { id: EXISTING_USER.id });
      assert.calledOnceWithExactly(update, { groups: ['crew'] });
    });

    it(`should return the updated user ${TestTypes.EXTERNAL}`, async () => {
      update.resolves({ ...EXISTING_USER, groups: ['crew'] });

      expect((await dao.setGroups(EXISTING_USER.id, ['crew']))?.groups).to.deep.equal(['crew']);
    });

    it(`should return null when no user has the id ${TestTypes.EXTERNAL}`, async () => {
      update.resolves(null);

      expect(await dao.setGroups(99, [])).to.equal(null);
    });
  });
});

// Contract: @prisma/orm-postgres 8.0.0-rc.28 interactive transactions (`db.transaction`, `where().forNoKeyUpdate()`)
// and SQLSTATE 23505 on a unique violation (`SqlQueryError.sqlState`).
describe('UserDao iRacing account', () => {
  const ME = 7;
  let locked: SinonStub;
  let owner: SinonStub;
  let txUpdate: SinonStub;
  let txWhere: SinonStub;
  let update: SinonStub;
  let transaction: SinonStub;
  let execute: SinonStub;
  let dao: UserDao;

  /** The raw statements the transaction ran, in order. */
  const statements = () =>
    execute.getCalls().map((c) => c.args[0] as { sql: string; values: unknown[] });

  const user = (over: Partial<User> = {}): User => ({
    ...EXISTING_USER,
    id: ME,
    iracing_id: null,
    ...over,
  });

  beforeEach(() => {
    locked = stub().resolves(user());
    owner = stub().resolves(null);
    txUpdate = stub().callsFake(async (data: Partial<User>) => user(data));
    txWhere = stub().returns({ forNoKeyUpdate: () => ({ first: locked }), update: txUpdate });
    execute = stub().resolves({ affectedRows: 1 });
    const raw = {
      sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
        affectedCount: () => ({ build: () => ({ sql: strings.join('?'), values }) }),
      }),
    };
    const tx = { orm: { public: { Users: { where: txWhere, first: owner } } }, raw, execute };
    transaction = stub().callsFake(async (fn: (t: typeof tx) => unknown) => fn(tx));
    update = stub().callsFake(async (data: Partial<User>) => user(data));
    const db = {
      transaction,
      orm: { public: { Users: { where: stub().returns({ update }) } } },
    } as unknown as Db;
    dao = UserDao.createInstance(db);
  });

  afterEach(() => restore());

  describe('#setChosenName', () => {
    it(`should store the chosen name ${TestTypes.EXTERNAL}`, async () => {
      const result = await dao.setChosenName(ME, 'Speedy J');

      assert.calledOnceWithExactly(update, { chosenName: 'Speedy J' });
      expect(result?.chosenName).to.equal('Speedy J');
    });

    it(`should clear the chosen name with null ${TestTypes.EXTERNAL}`, async () => {
      await dao.setChosenName(ME, null);

      assert.calledOnceWithExactly(update, { chosenName: null });
    });
  });

  describe('#updatePreferences', () => {
    it(`should merge the patch into the locked row's preferences ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ preferences: { streaming: { url: 'https://s.lan/a.m3u8' } } }));

      await dao.updatePreferences(ME, { streaming: { enabled: false } });

      assert.calledOnce(transaction);
      assert.calledOnceWithExactly(txUpdate, {
        preferences: { streaming: { url: 'https://s.lan/a.m3u8', enabled: false } },
      });
    });

    it(`should resolve to null when there is no such user ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(null);

      expect(await dao.updatePreferences(ME, { streaming: { enabled: false } })).to.equal(null);
      assert.notCalled(txUpdate);
    });
  });

  describe('#noteIracing', () => {
    it(`should bind the user to every session the account drove in when it links ${TestTypes.EXTERNAL}`, async () => {
      await dao.noteIracing(ME, '1000', 'Jane Doe');
      const [backfill] = statements();
      expect(backfill.sql).to.match(/INSERT INTO user_sessions/);
      expect(backfill.sql).to.match(/FROM car_occupancy WHERE driver_id = \?/);
      expect(backfill.sql).to.match(/car_idx >= 0/);
      expect(backfill.sql).to.match(/ON CONFLICT \(user_id, session_key, source\) DO NOTHING/);
      expect(backfill.values).to.deep.equal([ME, '1000', '1000', '1000']);
    });

    it(`should bind nothing when the sighting is not a new link ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ iracing_id: '1000' }));
      await dao.noteIracing(ME, '2000', 'John Smith');
      expect(statements()).to.deep.equal([]);
    });

    it(`should link an unowned account to a user who has none ${TestTypes.EXTERNAL}`, async () => {
      expect(await dao.noteIracing(ME, '1000', 'Jane Doe')).to.equal('linked');
      assert.calledOnceWithExactly(txUpdate, {
        iracing_id: '1000',
        iracingName: 'Jane Doe',
        iracingPendingId: null,
        iracingPendingName: null,
        iracingPendingReason: null,
      });
    });

    it(`should lock the user's row before deciding ${TestTypes.EXTERNAL}`, async () => {
      await dao.noteIracing(ME, '1000', 'Jane Doe');
      assert.calledWithExactly(txWhere.firstCall, { id: ME });
      assert.calledOnce(locked);
    });

    it(`should refresh the name of the account the user already has ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ iracing_id: '1000', iracingName: 'Jane D' }));
      expect(await dao.noteIracing(ME, '1000', 'Jane Doe')).to.equal('same');
      assert.calledOnceWithExactly(txUpdate, { iracingName: 'Jane Doe' });
    });

    it(`should write nothing when the account and name are unchanged ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ iracing_id: '1000', iracingName: 'Jane Doe' }));
      expect(await dao.noteIracing(ME, '1000', 'Jane Doe')).to.equal('same');
      assert.notCalled(txUpdate);
    });

    it(`should keep the known name when the sighting has none ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ iracing_id: '1000', iracingName: 'Jane Doe' }));
      expect(await dao.noteIracing(ME, '1000', null)).to.equal('same');
      assert.notCalled(txUpdate);
    });

    it(`should leave a different unowned account pending as different ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ iracing_id: '1000' }));
      expect(await dao.noteIracing(ME, '2000', 'John Smith')).to.equal('different');
      assert.calledOnceWithExactly(txUpdate, {
        iracingPendingId: '2000',
        iracingPendingName: 'John Smith',
        iracingPendingReason: 'different',
      });
    });

    it(`should leave an account another user owns pending as taken ${TestTypes.EXTERNAL}`, async () => {
      owner.resolves(user({ id: 9, iracing_id: '2000' }));
      expect(await dao.noteIracing(ME, '2000', 'John Smith')).to.equal('taken');
      assert.calledOnceWithExactly(owner, { iracing_id: '2000' });
      assert.calledOnceWithExactly(txUpdate, {
        iracingPendingId: '2000',
        iracingPendingName: 'John Smith',
        iracingPendingReason: 'taken',
      });
    });

    it(`should mark the sighting taken when another link wins the race ${TestTypes.EXTERNAL}`, async () => {
      txUpdate.rejects(new SqlQueryError('duplicate key value', { sqlState: '23505' }));
      expect(await dao.noteIracing(ME, '1000', 'Jane Doe')).to.equal('taken');
      assert.calledOnceWithExactly(update, {
        iracingPendingId: '1000',
        iracingPendingName: 'Jane Doe',
        iracingPendingReason: 'taken',
      });
    });

    it(`should answer no_user when the user is gone ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(null);
      expect(await dao.noteIracing(ME, '1000', 'Jane Doe')).to.equal('no_user');
      assert.notCalled(txUpdate);
    });

    it(`should pass any other failure on ${TestTypes.EXTERNAL}`, async () => {
      const failure = new SqlConnectionError('connect ECONNREFUSED 127.0.0.1:5432', {
        transient: true,
      });
      transaction.rejects(failure);
      expect(await dao.noteIracing(ME, '1000', 'Jane Doe').catch((err: unknown) => err)).to.equal(
        failure,
      );
      assert.notCalled(update);
    });
  });

  describe('#acceptIracing', () => {
    it(`should take the pending account from its owner, then link it ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(
        user({
          iracing_id: '1000',
          iracingPendingId: '2000',
          iracingPendingName: 'John Smith',
          iracingPendingReason: 'taken',
        }),
      );
      owner.resolves(user({ id: 9, iracing_id: '2000' }));
      const result = await dao.acceptIracing(ME);
      assert.calledWithExactly(txWhere.secondCall, { iracing_id: '2000' });
      assert.calledWithExactly(txUpdate.firstCall, { iracing_id: null, iracingName: null });
      assert.calledWithExactly(txWhere.thirdCall, { id: ME });
      assert.calledWithExactly(txUpdate.secondCall, {
        iracing_id: '2000',
        iracingName: 'John Smith',
        iracingPendingId: null,
        iracingPendingName: null,
        iracingPendingReason: null,
      });
      expect(result?.user.iracing_id).to.equal('2000');
      expect(result?.before).to.equal('1000');
      expect(result?.displaced).to.deep.equal({ userId: 9, iracingId: '2000' });
    });

    it(`should move the bindings: drop the old owner's and the user's, then backfill the user ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(
        user({ iracing_id: '1000', iracingPendingId: '2000', iracingPendingReason: 'taken' }),
      );
      owner.resolves(user({ id: 9, iracing_id: '2000' }));
      await dao.acceptIracing(ME);
      const [old, mine, backfill] = statements();
      expect(old.values).to.deep.equal([9]);
      expect(old.sql).to.match(
        /DELETE FROM user_sessions WHERE user_id = \? AND source = 'iracing_id'/,
      );
      expect(mine.values).to.deep.equal([ME]);
      expect(backfill.sql).to.match(/INSERT INTO user_sessions/);
      expect(backfill.values[0]).to.equal(ME);
      expect(backfill.values[1]).to.equal('2000');
    });

    it(`should displace nobody when the account was unowned ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ iracingPendingId: '2000', iracingPendingReason: 'different' }));
      expect((await dao.acceptIracing(ME))?.displaced).to.equal(null);
      expect(statements().map((s) => s.values[0])).to.deep.equal([ME, ME]);
    });

    it(`should answer null when nothing is pending ${TestTypes.EXTERNAL}`, async () => {
      expect(await dao.acceptIracing(ME)).to.equal(null);
      assert.notCalled(txUpdate);
    });
  });

  describe('#unlinkIracing', () => {
    it(`should clear the account and its name ${TestTypes.EXTERNAL}`, async () => {
      await dao.unlinkIracing(ME);
      assert.calledOnceWithExactly(txUpdate, { iracing_id: null, iracingName: null });
    });

    it(`should keep the bindings the account made and answer the account it was ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(user({ iracing_id: '1000' }));
      const result = await dao.unlinkIracing(ME);
      expect(result?.before).to.equal('1000');
      expect(statements()).to.deep.equal([]);
    });

    it(`should answer null for a user who is gone ${TestTypes.EXTERNAL}`, async () => {
      locked.resolves(null);
      expect(await dao.unlinkIracing(ME)).to.equal(null);
      assert.notCalled(execute);
    });
  });

  describe('#dismissIracing', () => {
    it(`should clear the pending sighting ${TestTypes.EXTERNAL}`, async () => {
      await dao.dismissIracing(ME);
      assert.calledOnceWithExactly(update, {
        iracingPendingId: null,
        iracingPendingName: null,
        iracingPendingReason: null,
      });
    });
  });
});
