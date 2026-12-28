import { expect } from 'chai';
import { restore, stub } from 'sinon';
import { MAX_SESSION_LAPS } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { Db } from '../prisma/db.js';
import { LapsDao } from './laps.dao.js';

// Contract: @prisma/orm-postgres 8.0.0-rc.43 collection API, as in race-events.dao.test.ts: where(fn) / orderBy([fn]) /
// limit(n) return a new collection and all() resolves the rows. The queries are checked against PostgreSQL in
// test/integration/persistence.test.ts.

/** A collection whose chain methods record their arguments and return itself. */
function createCollection(rows: unknown[] = []) {
  const collection = {
    where: stub(),
    orderBy: stub(),
    limit: stub(),
    all: stub().resolves(rows),
  };
  for (const method of ['where', 'orderBy', 'limit'] as const)
    collection[method].returns(collection);
  return collection;
}

/** Runs a recorded `where`/`orderBy` lambda against fields that describe what was asked of them. */
const fields = new Proxy(
  {},
  {
    get: (_t, field: string) => ({
      eq: (value: unknown) => ['eq', field, value],
      asc: () => ['asc', field],
      desc: () => ['desc', field],
    }),
  },
);

type Collection = ReturnType<typeof createCollection>;
const filtersOf = (c: Collection) =>
  c.where.getCalls().map((call) => (call.args[0] as (f: unknown) => unknown)(fields));
const orderOf = (c: Collection) =>
  (c.orderBy.firstCall.args[0] as Array<(f: unknown) => unknown>).map((fn) => fn(fields));

const lapRow = (lap: number, over: Record<string, unknown> = {}) => ({
  sessionKey: '77:0',
  carIdx: 12,
  lap,
  lapTime: 125.3,
  fuelStart: 60,
  fuelEnd: 56.9,
  fuelUsed: 3.1,
  validForPace: true,
  validForFuel: true,
  exclusions: [],
  completedAt: new Date(1_797_098_400_000),
  driverId: '900001',
  ...over,
});

const stintRow = (
  stintNo: number,
  startLap: number | null,
  endLap: number | null,
  driverId: string | null,
) => ({
  sessionKey: '77:0',
  carIdx: 12,
  stintNo,
  driverId,
  startedAt: new Date(1_797_098_400_000),
  endedAt: null,
  startLap,
  endLap,
  laps: null,
  closedReason: null,
});

const occupancyRow = (driverId: string | null, driverName: string | null, startedAtMs: number) => ({
  sessionKey: '77:0',
  carIdx: 12,
  driverId,
  driverName,
  startedAt: new Date(startedAtMs),
  endedAt: null,
  midStint: false,
});

describe('LapsDao', () => {
  let laps: Collection;
  let stints: Collection;
  let occupancy: Collection;

  const dao = () =>
    LapsDao.createInstance({
      orm: { public: { Laps: laps, Stints: stints, CarOccupancy: occupancy } },
    } as unknown as Db);

  beforeEach(() => {
    // The DAO asks for the newest laps first.
    laps = createCollection([lapRow(3), lapRow(2), lapRow(1)]);
    stints = createCollection([stintRow(1, 1, null, '900001')]);
    occupancy = createCollection([occupancyRow('900001', 'Jordan Hayes', 0)]);
  });

  afterEach(() => {
    restore();
  });

  it(`should read one car's rows in the session from each table ${TestTypes.EXTERNAL}`, async () => {
    await dao().forCar('77:0', 12);

    for (const collection of [laps, stints, occupancy]) {
      expect(filtersOf(collection)).to.deep.equal([
        ['eq', 'sessionKey', '77:0'],
        ['eq', 'carIdx', 12],
      ]);
    }
  });

  it(`should take the newest laps up to the cap, and stints and occupancy in order ${TestTypes.EXTERNAL}`, async () => {
    await dao().forCar('77:0', 12);

    expect(orderOf(laps)).to.deep.equal([['desc', 'lap']]);
    expect(laps.limit.firstCall.args).to.deep.equal([MAX_SESSION_LAPS]);
    expect(orderOf(stints)).to.deep.equal([['asc', 'stintNo']]);
    expect(orderOf(occupancy)).to.deep.equal([['asc', 'startedAt']]);
  });

  it(`should answer the laps oldest first ${TestTypes.EXTERNAL}`, async () => {
    const result = await dao().forCar('77:0', 12);

    expect(result.laps.map((l) => l.lap)).to.deep.equal([1, 2, 3]);
    expect(result).to.include({ sessionKey: '77:0', carIdx: 12 });
  });

  it(`should keep unknown values as null ${TestTypes.EXTERNAL}`, async () => {
    laps = createCollection([lapRow(1, { lapTime: null, fuelUsed: null, driverId: null })]);

    const [lap] = (await dao().forCar('77:0', 12)).laps;

    expect(lap).to.deep.equal({
      lap: 1,
      lapTime: null,
      fuelUsed: null,
      validForPace: true,
      validForFuel: true,
      exclusions: [],
      driverId: null,
    });
  });

  it(`should drop an exclusion the type does not know ${TestTypes.EXTERNAL}`, async () => {
    laps = createCollection([lapRow(1, { exclusions: ['out_lap', 'bogus', null, 'pit_road'] })]);

    const [lap] = (await dao().forCar('77:0', 12)).laps;

    expect(lap.exclusions).to.deep.equal(['out_lap', 'pit_road']);
  });

  it(`should name each stint's driver by their latest name in the car ${TestTypes.EXTERNAL}`, async () => {
    stints = createCollection([
      stintRow(1, 1, 28, '900001'),
      stintRow(2, 29, null, '900002'),
      stintRow(3, 40, null, null),
    ]);
    occupancy = createCollection([
      occupancyRow('900001', 'J. Hayes', 0),
      occupancyRow('900002', null, 1),
      occupancyRow('900002', 'Alex Moreau', 2),
      occupancyRow('900001', 'Jordan Hayes', 3),
    ]);

    const result = await dao().forCar('77:0', 12);

    expect(result.stints.map((s) => [s.stintNo, s.driverName])).to.deep.equal([
      [1, 'Jordan Hayes'],
      [2, 'Alex Moreau'],
      [3, null],
    ]);
  });

  it(`should leave out a stint that ended before the oldest lap returned ${TestTypes.EXTERNAL}`, async () => {
    laps = createCollection([lapRow(31), lapRow(30)]);
    stints = createCollection([
      stintRow(1, 1, 28, '900001'),
      stintRow(2, 29, 40, '900002'),
      stintRow(3, 41, null, '900001'),
    ]);

    const result = await dao().forCar('77:0', 12);

    expect(result.stints.map((s) => s.stintNo)).to.deep.equal([2, 3]);
  });

  it(`should keep every stint when the car has no laps yet ${TestTypes.EXTERNAL}`, async () => {
    laps = createCollection([]);
    stints = createCollection([stintRow(1, 1, null, '900001')]);

    const result = await dao().forCar('77:0', 12);

    expect(result).to.deep.equal({
      sessionKey: '77:0',
      carIdx: 12,
      stints: [
        { stintNo: 1, driverId: '900001', driverName: 'Jordan Hayes', startLap: 1, endLap: null },
      ],
      laps: [],
    });
  });
});

describe('LapsDao.earlierCars', () => {
  const row = (sessionKey: string, carIdx: number, teamName: string | null = 'Ours') => ({
    sessionKey,
    carIdx,
    carNumber: '14',
    teamName,
  });
  /** A table whose `where` chain answers by the filters asked for. */
  const table = (rows: Array<Record<string, unknown>>) => {
    const query = (filters: Array<[string, unknown]>) => ({
      where: (fn: (f: unknown) => unknown) => {
        const [, field, value] = fn(fields) as [string, string, unknown];
        return query([...filters, [field, value]]);
      },
      all: () => Promise.resolve(rows.filter((r) => filters.every(([f, v]) => r[f] === v))),
    });
    return query([]);
  };
  const dao = (cars: Array<Record<string, unknown>>) =>
    LapsDao.createInstance({
      orm: {
        public: {
          SessionCars: table(cars),
          Sessions: table([{ sessionKey: '77:0', sessionType: 'Practice' }]),
        },
      },
    } as unknown as Db);

  it(`should find the car by its number in earlier sessions, whatever its index ${TestTypes.EXTERNAL}`, async () => {
    const found = await dao([row('77:2', 3), row('77:0', 9), row('77:3', 3)]).earlierCars(
      '77:2',
      3,
    );

    expect(found).to.deep.equal([
      { sessionKey: '77:0', sessionNum: 0, sessionType: 'Practice', carIdx: 9 },
    ]);
  });

  it(`should refuse another team with the same number ${TestTypes.EXTERNAL}`, async () => {
    expect(
      await dao([row('77:1', 3), row('77:0', 3, 'Theirs')]).earlierCars('77:1', 3),
    ).to.deep.equal([]);
  });

  it(`should answer null while the car has no stored number ${TestTypes.EXTERNAL}`, async () => {
    expect(await dao([]).earlierCars('77:1', 3)).to.equal(null);
  });
});
