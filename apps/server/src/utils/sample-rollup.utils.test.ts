import { expect } from 'chai';
import type { ExplorerPoint } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  BUCKET_COLUMNS,
  CAR_STATS_SQL,
  TELEMETRY_STATS_SQL,
  bucketRows,
} from './sample-rollup.utils.js';

const point = (x: number, over: Partial<ExplorerPoint> = {}): ExplorerPoint => ({
  x,
  position: 2,
  classPosition: 1,
  gapToLeader: 1.5,
  gapAhead: 0.4,
  gapBehind: null,
  aheadCarIdx: 7,
  behindCarIdx: null,
  classGapAhead: null,
  classGapBehind: null,
  classAheadCarIdx: null,
  classBehindCarIdx: null,
  ...over,
});
const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();

describe('bucketRows', () => {
  it(`should give every point of a car its order and its 0.1-lap bucket ${TestTypes.UNIT}`, () => {
    const rows = bucketRows('601:0', [{ carIdx: 3, points: [point(2.05), point(2.15)] }]);

    expect(rows.map((r) => r.slice(0, 5))).to.deep.equal([
      ['601:0', 3, 0, 20, 2.05],
      ['601:0', 3, 1, 21, 2.15],
    ]);
  });

  it(`should keep a bucket that repeats when the car's x went back ${TestTypes.UNIT}`, () => {
    const rows = bucketRows('601:0', [
      { carIdx: 3, points: [point(2.05), point(2.15), point(2.07)] },
    ]);

    expect(rows.map((r) => [r[2], r[3]])).to.deep.equal([
      [0, 20],
      [1, 21],
      [2, 20],
    ]);
  });

  it(`should put 2.3 laps in bucket 23 ${TestTypes.UNIT}`, () => {
    expect(bucketRows('k', [{ carIdx: 0, points: [point(2.3)] }])[0][3]).to.equal(23);
  });

  it(`should give the point's fields in the column order, null kept null ${TestTypes.UNIT}`, () => {
    const [row] = bucketRows('k', [{ carIdx: 0, points: [point(1.0)] }]);

    expect(Object.fromEntries(BUCKET_COLUMNS.map((c, i) => [c, row[i]]))).to.deep.include({
      position: 2,
      class_position: 1,
      gap_to_leader: 1.5,
      gap_ahead: 0.4,
      gap_behind: null,
      ahead_car_idx: 7,
      behind_car_idx: null,
    });
  });

  it(`should number each car's points from 0 ${TestTypes.UNIT}`, () => {
    const rows = bucketRows('k', [
      { carIdx: 0, points: [point(1.0), point(1.1)] },
      { carIdx: 1, points: [point(1.0)] },
    ]);

    expect(rows.map((r) => [r[1], r[2]])).to.deep.equal([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
  });

  it(`should give no rows for a car without points ${TestTypes.UNIT}`, () => {
    expect(bucketRows('k', [{ carIdx: 0, points: [] }])).to.deep.equal([]);
  });
});

describe('stats SQL', () => {
  it(`should group car samples by car, lap, tenth of a lap and driver, unknowns as -1 and '' ${TestTypes.UNIT}`, () => {
    expect(squash(CAR_STATS_SQL)).to.include(
      "GROUP BY session_key, car_idx, coalesce(lap, -1), coalesce(floor(lap_dist_pct * 10)::int, -1), coalesce(driver_id, '')",
    );
  });

  it(`should keep count, sum, min and max of each car sample field ${TestTypes.UNIT}`, () => {
    expect(squash(CAR_STATS_SQL)).to.include(
      'sum(position::float8), count(position), min(position), max(position), sum(class_position::float8), count(class_position), min(class_position), max(class_position), sum(gap_to_leader::float8), count(gap_to_leader), min(gap_to_leader), max(gap_to_leader)',
    );
  });

  it(`should fill telemetry stats from one session's telemetry samples ${TestTypes.UNIT}`, () => {
    expect(squash(TELEMETRY_STATS_SQL)).to.match(
      /^INSERT INTO telemetry_sample_stats \(session_key, car_idx, lap, sub, driver_key, driver_id, first_ts, speed_sum, speed_n, speed_min, speed_max, throttle_sum,.* FROM telemetry_samples WHERE session_key = \$1/,
    );
  });
});
