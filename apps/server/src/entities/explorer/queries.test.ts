import { expect } from 'chai';
import { stub } from 'sinon';
import type { Pool } from 'pg';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { readRolledUp, readSeries } from './queries.js';

const row = (car_idx: number, x: number, over: Record<string, unknown> = {}) => ({
  car_idx,
  x,
  position: 2,
  class_position: 1,
  gap_to_leader: 1.5,
  gap_ahead: null,
  gap_behind: 0.4,
  ahead_car_idx: null,
  behind_car_idx: 5,
  class_gap_ahead: null,
  class_gap_behind: null,
  class_ahead_car_idx: null,
  class_behind_car_idx: null,
  ...over,
});

describe('readRolledUp', () => {
  // Contract: node-postgres 8 rows; `sessions.samples_rolled_up_at` (Docs/Specs/data-retention.md).
  it(`should be true for a session whose samples rolled up ${TestTypes.EXTERNAL}`, async () => {
    const query = stub().resolves({ rows: [{ rolled: true }] });

    expect(await readRolledUp({ query } as unknown as Pool, '601:0')).to.equal(true);
  });

  it(`should be false for a session that has not, or no session at all ${TestTypes.EXTERNAL}`, async () => {
    const query = stub();
    query.onFirstCall().resolves({ rows: [{ rolled: false }] });
    query.onSecondCall().resolves({ rows: [] });
    const pool = { query } as unknown as Pool;

    expect([await readRolledUp(pool, '601:0'), await readRolledUp(pool, 'none')]).to.deep.equal([false, false]);
  });
});

describe('readSeries', () => {
  it(`should give each car its stored points in order, null kept null ${TestTypes.EXTERNAL}`, async () => {
    const query = stub();
    query.onFirstCall().resolves({ rows: [{ car_idx: 0 }, { car_idx: 3 }] });
    query.onSecondCall().resolves({ rows: [row(0, 2.05), row(0, 2.15), row(3, 1.95, { position: null })] });

    const series = await readSeries({ query } as unknown as Pool, '601:0');

    expect(series.map((s) => [s.carIdx, s.points.map((p) => p.x)])).to.deep.equal([
      [0, [2.05, 2.15]],
      [3, [1.95]],
    ]);
    expect(series[0].points[0]).to.deep.equal({
      x: 2.05,
      position: 2,
      classPosition: 1,
      gapToLeader: 1.5,
      gapAhead: null,
      gapBehind: 0.4,
      aheadCarIdx: null,
      behindCarIdx: 5,
      classGapAhead: null,
      classGapBehind: null,
      classAheadCarIdx: null,
      classBehindCarIdx: null,
    });
    expect(series[1].points[0].position).to.equal(null);
  });

  it(`should read ten cars at a time so a long session fits the statement timeout ${TestTypes.EXTERNAL}`, async () => {
    const query = stub().resolves({ rows: [] });
    query.onFirstCall().resolves({ rows: Array.from({ length: 23 }, (_, car_idx) => ({ car_idx })) });

    await readSeries({ query } as unknown as Pool, '601:0');

    expect(query.args.slice(1).map(([, params]) => (params as unknown[])[1])).to.deep.equal([
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      [10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
      [20, 21, 22],
    ]);
  });

  it(`should give no series for a session without stored points ${TestTypes.EXTERNAL}`, async () => {
    const query = stub().resolves({ rows: [] });

    expect(await readSeries({ query } as unknown as Pool, '601:0')).to.deep.equal([]);
  });
});
