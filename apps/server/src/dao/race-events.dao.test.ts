import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { Db } from '../prisma/db.js';
import { RaceEventsDao } from './race-events.dao.js';

// Contract: @prisma/orm-postgres 8.0.0-rc.43 collection API — where(fn) / orderBy([fn]) / cursor({...}) / limit(n),
// each returning a new collection, and all() resolving the rows. The type and prefix filters build a real `or()`
// expression; they are checked against PostgreSQL in test/integration/persistence.test.ts.

/** A collection whose chain methods record their arguments and return itself. */
function createCollection(rows: unknown[] = []) {
  const collection = {
    where: stub(),
    orderBy: stub(),
    cursor: stub(),
    limit: stub(),
    all: stub().resolves(rows),
  };
  for (const method of ['where', 'orderBy', 'cursor', 'limit'] as const)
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
    }),
  },
);

describe('RaceEventsDao', () => {
  let collection: ReturnType<typeof createCollection>;
  let dao: RaceEventsDao;

  beforeEach(() => {
    collection = createCollection([{ id: 1n }]);
    dao = RaceEventsDao.createInstance({
      orm: { public: { RaceEvents: collection } },
    } as unknown as Db);
  });

  afterEach(() => {
    restore();
  });

  const query = { sessionKey: '77:0', types: [], prefixes: [], limit: 200 };
  const whereFilters = () =>
    collection.where.getCalls().map((c) => (c.args[0] as (f: unknown) => unknown)(fields));

  it(`should filter by session only when nothing else is asked ${TestTypes.EXTERNAL}`, async () => {
    await dao.page(query);

    expect(whereFilters()).to.deep.equal([['eq', 'sessionKey', '77:0']]);
  });

  it(`should add a car filter ${TestTypes.EXTERNAL}`, async () => {
    await dao.page({ ...query, carIdx: 7 });

    expect(whereFilters()).to.deep.equal([
      ['eq', 'sessionKey', '77:0'],
      ['eq', 'carIdx', 7],
    ]);
  });

  it(`should add one type filter when types or prefixes are asked for ${TestTypes.EXTERNAL}`, async () => {
    await dao.page({ ...query, types: ['hero:pit_entry'], prefixes: ['competitor:'] });

    assert.calledTwice(collection.where);
  });

  it(`should order by time, then id ${TestTypes.EXTERNAL}`, async () => {
    await dao.page(query);

    const orders = (collection.orderBy.firstCall.args[0] as Array<(f: unknown) => unknown>).map(
      (fn) => fn(fields),
    );
    expect(orders).to.deep.equal([
      ['asc', 'ts'],
      ['asc', 'id'],
    ]);
  });

  it(`should start from the beginning without a cursor ${TestTypes.EXTERNAL}`, async () => {
    await dao.page(query);

    assert.notCalled(collection.cursor);
  });

  it(`should resume after the cursor's time and id ${TestTypes.EXTERNAL}`, async () => {
    const after = { ts: new Date(5), id: 9n };

    await dao.page({ ...query, after });

    assert.calledOnceWithExactly(collection.cursor, { ts: after.ts, id: 9n });
  });

  it(`should limit the page and return the rows ${TestTypes.EXTERNAL}`, async () => {
    const rows = await dao.page({ ...query, limit: 50 });

    assert.calledOnceWithExactly(collection.limit as SinonStub, 50);
    expect(rows).to.deep.equal([{ id: 1n }]);
  });
});
