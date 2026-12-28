import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { FuelSettingsRow } from '../dao/fuel-settings.dao.js';
import { FuelSettingsError, FuelSettingsStore } from './fuel-settings.js';

const row = (fuelPerLap: number | null, stopFill: number | null): FuelSettingsRow => ({
  carName: 'MX-5',
  trackName: 'Okayama',
  fuelPerLap,
  stopFill,
  lapTime: null,
  updatedAt: new Date(0),
  updatedBy: null,
});

describe('FuelSettingsStore', () => {
  let get: SinonStub;
  let upsert: SinonStub;
  let logger: { warn: SinonStub; error: SinonStub };
  let store: FuelSettingsStore;

  beforeEach(() => {
    get = stub();
    upsert = stub();
    logger = { warn: stub(), error: stub() };
    store = new FuelSettingsStore({ get, upsert }, logger as unknown as NamespacedLogger);
  });

  afterEach(() => restore());

  it(`should know no setting before one is loaded ${TestTypes.UNIT}`, () => {
    expect(store.get('MX-5', 'Okayama')).to.equal(null);
  });

  it(`should cache the setting it loads ${TestTypes.EXTERNAL}`, async () => {
    get.resolves(row(2.4, null));
    expect(await store.load('MX-5', 'Okayama')).to.deep.equal({ fuelPerLap: 2.4, stopFill: null });
    expect(store.get('MX-5', 'Okayama')).to.deep.equal({ fuelPerLap: 2.4, stopFill: null });
    assert.calledOnceWithExactly(get, 'MX-5', 'Okayama');
  });

  it(`should keep settings for other cars and tracks apart ${TestTypes.EXTERNAL}`, async () => {
    get.resolves(row(2.4, null));
    await store.load('MX-5', 'Okayama');
    expect(store.get('MX-5', 'Spa')).to.equal(null);
  });

  it(`should forget a cached setting the database no longer has ${TestTypes.EXTERNAL}`, async () => {
    get.onFirstCall().resolves(row(2.4, null)).onSecondCall().resolves(null);
    await store.load('MX-5', 'Okayama');
    expect(await store.load('MX-5', 'Okayama')).to.equal(null);
    expect(store.get('MX-5', 'Okayama')).to.equal(null);
  });

  it(`should keep the cached setting and log when the database cannot be read ${TestTypes.EXTERNAL}`, async () => {
    get.onFirstCall().resolves(row(2.4, null)).onSecondCall().rejects(new Error('ECONNREFUSED'));
    await store.load('MX-5', 'Okayama');
    expect(await store.load('MX-5', 'Okayama')).to.deep.equal({ fuelPerLap: 2.4, stopFill: null });
    assert.calledOnce(logger.warn);
  });

  it(`should save to the database, then the cache, then tell listeners ${TestTypes.EXTERNAL}`, async () => {
    upsert.resolves(row(2.5, 50));
    const listener = stub();
    store.onChange(listener);
    const saved = await store.save('MX-5', 'Okayama', { fuelPerLap: 2.5, stopFill: 50 }, 'Jane');

    expect(saved).to.deep.equal({ fuelPerLap: 2.5, stopFill: 50 });
    assert.calledOnceWithExactly(
      upsert,
      'MX-5',
      'Okayama',
      { fuelPerLap: 2.5, stopFill: 50 },
      'Jane',
    );
    expect(store.get('MX-5', 'Okayama')).to.deep.equal({ fuelPerLap: 2.5, stopFill: 50 });
    assert.calledOnceWithExactly(listener, 'MX-5', 'Okayama', { fuelPerLap: 2.5, stopFill: 50 });
  });

  it(`should refuse with unavailable and leave the cache when the database write fails ${TestTypes.EXTERNAL}`, async () => {
    upsert.rejects(new Error('ECONNREFUSED'));
    const listener = stub();
    store.onChange(listener);
    const err = await store
      .save('MX-5', 'Okayama', { fuelPerLap: 2.5, stopFill: null }, null)
      .catch((e: unknown) => e);

    expect(err).to.be.instanceOf(FuelSettingsError);
    expect(err).to.include({ code: 'unavailable', statusCode: 503 });
    expect(store.get('MX-5', 'Okayama')).to.equal(null);
    assert.notCalled(listener);
  });

  it(`should refuse with schema_outdated when the table is missing ${TestTypes.EXTERNAL}`, async () => {
    // Contract: Prisma 8 SqlQueryError carries the SQLSTATE as `sqlState`.
    upsert.rejects(
      Object.assign(new Error('relation "public.fuel_settings" does not exist'), {
        sqlState: '42P01',
      }),
    );
    const err = await store
      .save('MX-5', 'Okayama', { fuelPerLap: 2.5, stopFill: null }, null)
      .catch((e: unknown) => e);

    expect(err).to.be.instanceOf(FuelSettingsError);
    expect(err).to.include({ code: 'schema_outdated', statusCode: 503 });
    expect((err as Error).message).to.equal(
      'Fuel settings could not be saved: the database needs a migration; restart the server to apply it',
    );
    expect(store.get('MX-5', 'Okayama')).to.equal(null);
  });

  it(`should refuse with schema_outdated when a column is missing ${TestTypes.EXTERNAL}`, async () => {
    upsert.rejects(
      Object.assign(new Error('column "stop_fill" does not exist'), { sqlState: '42703' }),
    );
    const err = await store
      .save('MX-5', 'Okayama', { fuelPerLap: 2.5, stopFill: null }, null)
      .catch((e: unknown) => e);

    expect(err).to.include({ code: 'schema_outdated', statusCode: 503 });
  });

  it(`should log that the schema is behind when a read finds no table ${TestTypes.EXTERNAL}`, async () => {
    get.rejects(
      Object.assign(new Error('relation "public.fuel_settings" does not exist'), {
        sqlState: '42P01',
      }),
    );
    expect(await store.load('MX-5', 'Okayama')).to.equal(null);
    expect(logger.warn.firstCall.args[0]).to.equal(
      'Fuel settings could not be read: the database schema is behind',
    );
  });

  it(`should log a failing listener and still tell the others ${TestTypes.ORCHESTRATION}`, async () => {
    upsert.resolves(row(2.5, null));
    const other = stub();
    store.onChange(() => {
      throw new Error('boom');
    });
    store.onChange(other);
    await store.save('MX-5', 'Okayama', { fuelPerLap: 2.5, stopFill: null }, null);

    assert.calledOnce(logger.error);
    assert.calledOnce(other);
  });

  it(`should stop telling a listener once it unsubscribes ${TestTypes.ORCHESTRATION}`, async () => {
    upsert.resolves(row(2.5, null));
    const listener = stub();
    store.onChange(listener)();
    await store.save('MX-5', 'Okayama', { fuelPerLap: 2.5, stopFill: null }, null);
    assert.notCalled(listener);
  });
});
