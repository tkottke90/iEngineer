import { expect } from 'chai';
import { SqlConnectionError } from '@prisma/orm-family-sql/errors';
import { assert, restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import type { Db } from '../prisma/db.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { FuelSettingsDao, type FuelSettingsRow } from './fuel-settings.dao.js';

const ROW: FuelSettingsRow = {
  carName: 'Dallara P217 LMP2',
  trackName: 'daytona 2011 road',
  fuelPerLap: 2.41,
  stopFill: null,
  lapTime: null,
  updatedAt: new Date('2026-12-15T12:00:00.000Z'),
  updatedBy: 'Jane Racer',
};

// Contract: @prisma/orm-postgres 8.0.0-rc.28 collection API (`first`, `upsert`) and the driver-normalized errors from
// @prisma/orm-family-sql/errors.
describe('FuelSettingsDao', () => {
  let first: SinonStub;
  let upsert: SinonStub;
  let dao: FuelSettingsDao;

  beforeEach(() => {
    first = stub();
    upsert = stub();
    const db = { orm: { public: { FuelSettings: { first, upsert } } } } as unknown as Db;
    dao = FuelSettingsDao.createInstance(db);
  });

  afterEach(() => restore());

  describe('#get', () => {
    it(`should look the setting up by car and track ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(ROW);
      expect(await dao.get('Dallara P217 LMP2', 'daytona 2011 road')).to.equal(ROW);
      assert.calledOnceWithExactly(first, {
        carName: 'Dallara P217 LMP2',
        trackName: 'daytona 2011 road',
      });
    });

    it(`should return null when the car and track have no setting ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(null);
      expect(await dao.get('MX-5', 'Okayama')).to.equal(null);
    });

    it(`should pass a connection failure on ${TestTypes.EXTERNAL}`, async () => {
      first.rejects(new SqlConnectionError('connect ECONNREFUSED'));
      await dao.get('MX-5', 'Okayama').then(
        () => expect.fail('expected a rejection'),
        (err: unknown) => expect(err).to.be.instanceOf(SqlConnectionError),
      );
    });
  });

  describe('#upsert', () => {
    it(`should create or replace the setting keyed on car and track ${TestTypes.EXTERNAL}`, async () => {
      const clock = useFakeTimers(new Date('2026-12-15T12:00:00.000Z'));
      upsert.resolves(ROW);
      const row = await dao.upsert(
        'Dallara P217 LMP2',
        'daytona 2011 road',
        { fuelPerLap: 2.41, stopFill: null },
        'Jane Racer',
      );
      clock.restore();

      expect(row).to.equal(ROW);
      const fields = {
        fuelPerLap: 2.41,
        stopFill: null,
        updatedBy: 'Jane Racer',
        updatedAt: new Date('2026-12-15T12:00:00.000Z'),
      };
      assert.calledOnceWithExactly(upsert, {
        create: { carName: 'Dallara P217 LMP2', trackName: 'daytona 2011 road', ...fields },
        update: fields,
        conflictOn: { carName: 'Dallara P217 LMP2', trackName: 'daytona 2011 road' },
      });
    });

    it(`should pass a connection failure on ${TestTypes.EXTERNAL}`, async () => {
      upsert.rejects(new SqlConnectionError('connect ECONNREFUSED'));
      await dao.upsert('MX-5', 'Okayama', { fuelPerLap: 2, stopFill: null }, null).then(
        () => expect.fail('expected a rejection'),
        (err: unknown) => expect(err).to.be.instanceOf(SqlConnectionError),
      );
    });
  });
});
