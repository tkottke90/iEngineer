/**
 * Sample rollups and the guarded retention delete against real PostgreSQL (Docs/Specs/data-retention.md): a rolled-up
 * session keeps exactly the explorer's points and exact counts and sums for metrics, and retention deletes raw rows only
 * of rolled-up sessions and of no session.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`. It is skipped when DATABASE_TEST_URL is unset.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/retention.test.ts
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import pg from 'pg';
import type { ExplorerPoint } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import {
  foldSessionSamples,
  newSampleState,
  readCarClasses,
  seriesOf,
} from '../../src/entities/retention/sample-series.js';
import { SampleRollup } from '../../src/entities/retention/sample-rollup.js';
import { applyRetention } from '../../src/utils/pg-writer.utils.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const KEY = 'retention-1:0';
const T0 = Date.now() - 2 * 3_600_000;
const silent = { info() {}, warn() {}, error() {}, debug() {} } as unknown as NamespacedLogger;

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

function migrate(url: string): void {
  execFileSync('npx', ['prisma', 'db', 'migrate', '--db', url, '--no-advance-ref', '--yes'], {
    cwd: SERVER_ROOT,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
}

describe('sample rollups (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let rollupPool: pg.Pool;
  let rollup: SampleRollup;

  const session = (key: string, endedMinutesAgo: number | null) =>
    pool.query(`INSERT INTO sessions (session_key, started_at, ended_at) VALUES ($1, $2, $3)`, [
      key,
      new Date(T0),
      endedMinutesAgo === null ? null : new Date(Date.now() - endedMinutesAgo * 60_000),
    ]);
  const carSample = (
    key: string,
    tick: number,
    carIdx: number,
    v: {
      lap: number | null;
      dist: number | null;
      pos: number;
      gap: number | null;
      driver?: string;
    },
  ) =>
    pool.query(
      `INSERT INTO car_samples (session_key, car_idx, ts, lap, lap_dist_pct, position, class_position, gap_to_leader, driver_id)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8)`,
      [key, carIdx, new Date(T0 + tick * 5000), v.lap, v.dist, v.pos, v.gap, v.driver ?? 'A'],
    );
  const telemetrySample = (
    key: string,
    tick: number,
    v: { lap: number | null; dist: number | null; speed: number | null; driver?: string },
  ) =>
    pool.query(
      `INSERT INTO telemetry_samples (session_key, car_idx, ts, lap, lap_dist_pct, speed, throttle, fuel_level, driver_id)
       VALUES ($1, 0, $2, $3, $4, $5, 0.5, 20, $6)`,
      [key, new Date(T0 + tick * 1000), v.lap, v.dist, v.speed, v.driver ?? 'A'],
    );

  /** Two cars over a lap boundary: car 0 crosses in the frame where its lap counter lags its distance. */
  async function seed(key: string): Promise<void> {
    const car0 = [
      { lap: 2, dist: 0.85, pos: 1, gap: 0 },
      { lap: 2, dist: 0.95, pos: 1, gap: 0 },
      { lap: 2, dist: 0.02, pos: 1, gap: 0 }, // the wrap frame: lap 3 by distance
      { lap: 3, dist: 0.08, pos: 1, gap: 0 },
      { lap: 3, dist: null, pos: 2, gap: 0.4 }, // no distance: no place on the axis
      { lap: 3, dist: 0.21, pos: 2, gap: 0.3 },
    ];
    const car1 = [
      { lap: 2, dist: 0.8, pos: 2, gap: 1.5 },
      { lap: 2, dist: 0.9, pos: 2, gap: 1.2 },
      { lap: 2, dist: 0.99, pos: 2, gap: 0.9 },
      { lap: 3, dist: 0.05, pos: 2, gap: 0.6 },
      { lap: 3, dist: 0.12, pos: 1, gap: 0, driver: 'B' },
      { lap: 3, dist: 0.18, pos: 1, gap: 0, driver: 'B' },
    ];
    for (let t = 0; t < car0.length; t++) {
      await carSample(key, t, 0, car0[t]);
      await carSample(key, t, 1, car1[t]);
    }
    const speeds = [180, 190, null, 200, 210, 205, 150];
    for (let t = 0; t < speeds.length; t++) {
      await telemetrySample(key, t, { lap: 2, dist: 0.9 + t * 0.01, speed: speeds[t] });
    }
    await telemetrySample(key, 9, { lap: null, dist: null, speed: 170 });
  }

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    const name = decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1));
    if (!name.endsWith('_test')) {
      throw new Error(
        `DATABASE_TEST_URL must name a database ending in _test (got "${name}"): this test drops every table`,
      );
    }
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await dropAll(pool);
    migrate(DATABASE_URL);
  });

  after(async () => {
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE sessions, user_sessions, session_incident_limits, session_cars, car_samples, telemetry_samples, car_sample_buckets, car_sample_stats, telemetry_sample_stats',
    );
    rollupPool = new pg.Pool({ connectionString: DATABASE_URL });
    rollup = new SampleRollup(
      'unused',
      silent,
      { liveKeys: () => ['live-1:0'] },
      {},
      () => rollupPool,
    );
  });

  afterEach(async () => {
    await rollup.stop();
  });

  it(`keeps exactly the points the explorer builds from the raw samples ${TestTypes.EXTERNAL}`, async () => {
    await session(KEY, 10);
    await seed(KEY);
    const expected = newSampleState();
    await foldSessionSamples(pool, KEY, false, expected, await readCarClasses(pool, KEY));

    await rollup.rollUp(KEY);

    const { rows } = await pool.query(
      `SELECT car_idx, x, position, class_position, gap_to_leader, gap_ahead, gap_behind, ahead_car_idx, behind_car_idx,
              class_gap_ahead, class_gap_behind, class_ahead_car_idx, class_behind_car_idx
         FROM car_sample_buckets WHERE session_key = $1 ORDER BY car_idx, seq`,
      [KEY],
    );
    const stored = [0, 1].map((carIdx) => ({
      carIdx,
      points: rows
        .filter((r) => r.car_idx === carIdx)
        .map(
          (r): ExplorerPoint => ({
            x: r.x,
            position: r.position,
            classPosition: r.class_position,
            gapToLeader: r.gap_to_leader,
            gapAhead: r.gap_ahead,
            gapBehind: r.gap_behind,
            aheadCarIdx: r.ahead_car_idx,
            behindCarIdx: r.behind_car_idx,
            classGapAhead: r.class_gap_ahead,
            classGapBehind: r.class_gap_behind,
            classAheadCarIdx: r.class_ahead_car_idx,
            classBehindCarIdx: r.class_behind_car_idx,
          }),
        ),
    }));
    expect(stored).to.deep.equal(seriesOf(expected));
    expect(rows.length).to.be.greaterThan(2);
  });

  it(`keeps exact counts, sums, minimums and maximums for metrics ${TestTypes.EXTERNAL}`, async () => {
    await session(KEY, 10);
    await seed(KEY);
    const raw = (
      await pool.query(
        `SELECT driver_id, count(position)::int n, sum(position)::float8 s, min(gap_to_leader)::float8 lo, max(gap_to_leader)::float8 hi
           FROM car_samples WHERE session_key = $1 GROUP BY driver_id ORDER BY driver_id`,
        [KEY],
      )
    ).rows;
    const rawSpeed = (
      await pool.query(
        `SELECT count(speed)::int n, avg(speed)::float8 a, min(speed)::float8 lo, max(speed)::float8 hi FROM telemetry_samples WHERE session_key = $1`,
        [KEY],
      )
    ).rows[0];

    await rollup.rollUp(KEY);

    const rolled = (
      await pool.query(
        `SELECT driver_id, sum(position_n)::int n, sum(position_sum)::float8 s, min(gap_to_leader_min)::float8 lo, max(gap_to_leader_max)::float8 hi
           FROM car_sample_stats WHERE session_key = $1 GROUP BY driver_id ORDER BY driver_id`,
        [KEY],
      )
    ).rows;
    const rolledSpeed = (
      await pool.query(
        `SELECT sum(speed_n)::int n, (sum(speed_sum) / nullif(sum(speed_n), 0))::float8 a, min(speed_min)::float8 lo, max(speed_max)::float8 hi
           FROM telemetry_sample_stats WHERE session_key = $1`,
        [KEY],
      )
    ).rows[0];
    expect(rolled).to.deep.equal(raw);
    expect(rolledSpeed).to.deep.equal(rawSpeed);
  });

  it(`marks the session, and a second rollup replaces the first ${TestTypes.EXTERNAL}`, async () => {
    await session(KEY, 10);
    await seed(KEY);

    await rollup.rollUp(KEY);
    await rollup.rollUp(KEY);

    const { rows } = await pool.query(
      'SELECT samples_rolled_up_at FROM sessions WHERE session_key = $1',
      [KEY],
    );
    expect(rows[0].samples_rolled_up_at).to.be.instanceOf(Date);
    const counts = await pool.query(
      `SELECT (SELECT count(*)::int FROM car_sample_stats WHERE session_key = $1) AS stats,
              (SELECT count(DISTINCT (car_idx, seq))::int FROM car_sample_buckets WHERE session_key = $1) AS points,
              (SELECT count(*)::int FROM car_sample_buckets WHERE session_key = $1) AS rows`,
      [KEY],
    );
    expect(counts.rows[0].points).to.equal(counts.rows[0].rows);
  });

  it(`sweeps up settled sessions only, never a live one ${TestTypes.EXTERNAL}`, async () => {
    await session('settled:0', 10);
    await session('just-ended:0', 1);
    await session('live-1:0', 10);
    await session('rolled:0', 10);
    await pool.query(
      `UPDATE sessions SET samples_rolled_up_at = now() WHERE session_key = 'rolled:0'`,
    );

    expect(await rollup.candidates()).to.deep.equal(['settled:0']);
  });

  it(`sweeps up a session that never ended once it has been quiet for an hour ${TestTypes.EXTERNAL}`, async () => {
    await session('quiet:0', null);
    await carSample('quiet:0', 0, 0, { lap: 1, dist: 0.5, pos: 1, gap: 0 });
    await session('busy:0', null);
    await pool.query(
      `INSERT INTO car_samples (session_key, car_idx, ts, lap, lap_dist_pct) VALUES ('busy:0', 0, now(), 1, 0.5)`,
    );

    expect(await rollup.candidates()).to.deep.equal(['quiet:0']);
  });

  it(`deletes raw samples past the window only of rolled-up sessions and of none ${TestTypes.EXTERNAL}`, async () => {
    await session(KEY, 10);
    await seed(KEY);
    await rollup.rollUp(KEY);
    await session('waiting:0', 10);
    await seed('waiting:0');
    await seed('orphan:0');
    await pool.query(`UPDATE car_samples SET ts = ts - interval '40 days'`);
    await pool.query(`UPDATE telemetry_samples SET ts = ts - interval '40 days'`);

    await applyRetention(pool, 30);

    const { rows } = await pool.query(
      `SELECT session_key, count(*)::int n FROM car_samples GROUP BY session_key ORDER BY session_key`,
    );
    expect(rows).to.deep.equal([{ session_key: 'waiting:0', n: 12 }]);
    const tel = await pool.query(`SELECT DISTINCT session_key FROM telemetry_samples`);
    expect(tel.rows).to.deep.equal([{ session_key: 'waiting:0' }]);
  });
});
