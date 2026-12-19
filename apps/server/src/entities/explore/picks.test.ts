import { expect } from 'chai';
import { stub } from 'sinon';
import type { Pool } from 'pg';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { finishedStandings, resolvePicks, standingsOf } from './picks.js';

const row = (
  carIdx: number,
  position: number | null,
  classPosition: number | null = position,
  className = 'A',
) => ({
  carIdx,
  position,
  classPosition,
  className,
});
// Car 3 leads class A, car 1 leads overall in class B; the caller drives car 5.
const STANDINGS = [row(1, 1, 1, 'B'), row(3, 2, 1), row(5, 3, 2), row(8, 4, 3)];

describe('resolvePicks', () => {
  it(`should name the cars around the caller's car ${TestTypes.UNIT}`, () => {
    const r = resolvePicks(
      ['player', 'ahead', 'behind', 'leader', 'classLeader'],
      'k',
      5,
      STANDINGS,
    );
    expect(r.cars).to.deep.equal([5, 3, 8, 1]);
    expect(r.byCar).to.deep.equal(
      new Map([
        [5, ['player']],
        [3, ['ahead', 'classLeader']],
        [8, ['behind']],
        [1, ['leader']],
      ]),
    );
    expect(r.unresolved).to.deep.equal([]);
  });

  it(`should keep a specific car as given, after the relative picks it sits among ${TestTypes.UNIT}`, () => {
    expect(resolvePicks([42, 'player'], 'k', 5, STANDINGS).cars).to.deep.equal([42, 5]);
  });

  it(`should give one car once when two picks name it ${TestTypes.UNIT}`, () => {
    const r = resolvePicks(['player', 'leader'], 'k', 1, STANDINGS);
    expect(r.cars).to.deep.equal([1]);
    expect(r.byCar.get(1)).to.deep.equal(['player', 'leader']);
  });

  it(`should leave no car ahead of the leader, as none ${TestTypes.UNIT}`, () => {
    expect(resolvePicks(['ahead'], 'k', 1, STANDINGS).unresolved).to.deep.equal([
      { pick: 'ahead', sessionKey: 'k', reason: 'none' },
    ]);
  });

  it(`should leave every pick but the leader unresolved when the caller has no car ${TestTypes.UNIT}`, () => {
    const r = resolvePicks(['player', 'ahead', 'leader'], 'k', null, STANDINGS);
    expect(r.cars).to.deep.equal([1]);
    expect(r.unresolved.map((u) => [u.pick, u.reason])).to.deep.equal([
      ['player', 'no_car'],
      ['ahead', 'no_car'],
    ]);
  });
});

describe('standingsOf', () => {
  it(`should read live cars, a position of 0 as none and the class by id ${TestTypes.UNIT}`, () => {
    expect(
      standingsOf([
        { carIdx: 2, position: 4, classPosition: 2, carClassId: 9 },
        { carIdx: 6, position: 0, classPosition: 0, carClassId: 9 },
      ]),
    ).to.deep.equal([
      { carIdx: 2, position: 4, classPosition: 2, className: '9' },
      { carIdx: 6, position: null, classPosition: null, className: '9' },
    ]);
  });
});

// Contract: car_samples, car_sample_buckets and session_cars as Docs/Specs/data-retention.md and the Prisma contract.
describe('finishedStandings', () => {
  const sql = (pool: { query: ReturnType<typeof stub> }, i: number) =>
    String(pool.query.getCall(i).args[0]);

  it(`should read the session's last sampling tick ${TestTypes.EXTERNAL}`, async () => {
    const pool = {
      query: stub().resolves({
        rows: [{ car_idx: 2, position: 1, class_position: 1, car_class_id: 4 }],
      }),
    };

    const rows = await finishedStandings(pool as unknown as Pool, 'k:0');

    expect(rows).to.deep.equal([{ carIdx: 2, position: 1, classPosition: 1, className: '4' }]);
    expect(sql(pool, 0)).to.include(
      't.ts = (SELECT max(ts) FROM car_samples WHERE session_key = $1)',
    );
    expect(pool.query.firstCall.args[1]).to.deep.equal(['k:0']);
  });

  it(`should fall back to each car's last stored point once the raw samples are gone ${TestTypes.EXTERNAL}`, async () => {
    const pool = { query: stub() };
    pool.query.onFirstCall().resolves({ rows: [] });
    pool.query
      .onSecondCall()
      .resolves({ rows: [{ car_idx: 7, position: 3, class_position: null, car_class_id: null }] });

    const rows = await finishedStandings(pool as unknown as Pool, 'k:0');

    expect(rows).to.deep.equal([{ carIdx: 7, position: 3, classPosition: null, className: null }]);
    expect(sql(pool, 1)).to.include('DISTINCT ON (b.car_idx)');
    expect(sql(pool, 1)).to.include('ORDER BY b.car_idx, b.seq DESC');
  });

  it(`should reject with the database's error ${TestTypes.EXTERNAL}`, async () => {
    const pool = {
      query: stub().rejects(Object.assign(new Error('down'), { code: 'ECONNREFUSED' })),
    };
    let caught: unknown;
    try {
      await finishedStandings(pool as unknown as Pool, 'k:0');
    } catch (err) {
      caught = err;
    }
    expect(caught).to.be.instanceOf(Error);
  });
});
