import { expect } from 'chai';
import type { Pool } from 'pg';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { drivingTimeByDriver } from './car-queries.js';

// Contract: pg@8.23.1 `pool.query(text, values)` resolving `{ rows }`; aggregates and counts come back as strings.

const AS_OF = new Date('2026-12-13T12:00:00.000Z');

describe('drivingTimeByDriver', () => {
  let query: SinonStub;
  let pool: Pool;

  beforeEach(() => {
    query = stub().resolves({ rows: [] });
    pool = { query } as unknown as Pool;
  });

  afterEach(() => {
    restore();
  });

  it(`should query by session, car and the time an open occupancy counts up to ${TestTypes.EXTERNAL}`, async () => {
    await drivingTimeByDriver(pool, '77:0', 5, AS_OF);

    assert.calledOnceWithExactly(query, match(/FROM car_occupancy/), ['77:0', 5, AS_OF]);
  });

  it(`should turn the seconds, stint and lap counts into numbers ${TestTypes.EXTERNAL}`, async () => {
    query.resolves({
      rows: [
        { driver_id: '841653', driver_name: 'Jane', seconds: '1040.5', stints: '2', laps: '31' },
      ],
    });

    expect(await drivingTimeByDriver(pool, '77:0', 5, AS_OF)).to.deep.equal([
      { driverId: '841653', driverName: 'Jane', seconds: 1040.5, stints: 2, laps: 31 },
    ]);
  });

  it(`should keep the time when nobody could be identified as a null driver ${TestTypes.EXTERNAL}`, async () => {
    query.resolves({
      rows: [{ driver_id: null, driver_name: null, seconds: '60', stints: '0', laps: '0' }],
    });

    expect((await drivingTimeByDriver(pool, '77:0', 5, AS_OF))[0]).to.include({
      driverId: null,
      seconds: 60,
    });
  });

  it(`should return no rows for a car with no occupancy ${TestTypes.EXTERNAL}`, async () => {
    expect(await drivingTimeByDriver(pool, '77:0', 5, AS_OF)).to.deep.equal([]);
  });
});
