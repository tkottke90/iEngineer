/**
 * The session explorer's snapshot against real PostgreSQL, ported from apps/hub-server/tests/integration/explorer.test.ts:
 * stint ownership, fractional x, gap to the car ahead, null as a gap, incremental reads of a live session, and a stale
 * snapshot instead of a failure when the database goes away (through ExplorerService's cache).
 *
 * It drops every contract table and Prisma's migration record (the `prisma` schema) before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset. The tables come from the Prisma migrations, applied as in
 * test/integration/persistence.test.ts.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/explorer.test.ts
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import pg from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import { buildSnapshot, newSampleState } from '../../src/entities/explorer/build.js';
import { ExplorerService } from '../../src/entities/explorer/explorer-service.js';
import { SampleRollup } from '../../src/entities/retention/sample-rollup.js';
import { sliceSnapshot } from '../../src/utils/explorer-slice.utils.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const KEY = 'explorer-1:0';
const T0 = 1_700_000_000_000;
const silent = { info() {}, warn() {}, error() {}, debug() {} } as unknown as NamespacedLogger;

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  // Prisma's migration record: `prisma` since 8.0.0-rc.43, `prisma_contract` before. Left behind, the next migrate
  // thinks the dropped tables still exist and applies nothing.
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

function migrate(url: string): void {
  execFileSync('npx', ['prisma', 'db', 'migrate', '--db', url, '--no-advance-ref', '--yes'], {
    cwd: SERVER_ROOT,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
}

describe('session explorer (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let service: ExplorerService;
  /** Set to make the service's pool fail every query, as when the database goes away. */
  let broken = false;

  const sample = (
    tick: number,
    carIdx: number,
    v: { lap: number; dist: number | null; pos: number; gap: number | null },
  ) =>
    pool.query(
      `INSERT INTO car_samples (session_key, car_idx, ts, lap, lap_dist_pct, position, class_position, gap_to_leader)
       VALUES ($1,$2,$3,$4,$5,$6,$6,$7)`,
      [KEY, carIdx, new Date(T0 + tick * 5000), v.lap, v.dist, v.pos, v.gap],
    );

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    const name = databaseName(DATABASE_URL);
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
      `TRUNCATE sessions, user_sessions, laps, stints, car_samples, session_cars, car_occupancy, pit_stops,
                car_sample_buckets, car_sample_stats, telemetry_sample_stats`,
    );
    // A fresh service per test is a fresh cache. Its pool forwards to the real one until `broken` is set.
    broken = false;
    const switchable = {
      on() {},
      end: async () => {},
      query: (...args: unknown[]) =>
        broken
          ? Promise.reject(new Error('connection terminated'))
          : (pool.query as (...a: unknown[]) => Promise<unknown>)(...args),
    } as unknown as pg.Pool;
    service = new ExplorerService(
      'unused',
      silent,
      { liveKeys: () => [], playerCarIdx: () => null, publish: () => {}, subscriberCount: () => 0 },
      () => switchable,
    );
    await pool.query(`INSERT INTO sessions (session_key, started_at) VALUES ($1, $2)`, [
      KEY,
      new Date(T0),
    ]);
    for (const c of [0, 1])
      await pool.query(
        `INSERT INTO session_cars (session_key, car_idx, car_class_id, car_number) VALUES ($1,$2,1,$3)`,
        [KEY, c, String(10 + c)],
      );
    // Car 0: stint 1 owns laps 1..4 (the in lap included), stint 2 is open from lap 4.
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, start_lap, end_lap)
       VALUES ($1,0,1,'A',$2,$3,0,3), ($1,0,2,'B',$3,NULL,4,NULL)`,
      [KEY, new Date(T0), new Date(T0 + 40_000)],
    );
    for (let lap = 1; lap <= 6; lap++)
      await pool.query(
        `INSERT INTO laps (session_key, car_idx, lap, driver_id, lap_time, valid_for_fuel, valid_for_pace, exclusions, completed_at)
         VALUES ($1,0,$2,$3,$4,true,$5,$6,$7)`,
        [
          KEY,
          lap,
          lap <= 4 ? 'A' : 'B',
          90 + lap,
          lap !== 2,
          lap === 4 ? ['in_lap'] : [],
          new Date(T0 + lap * 1000),
        ],
      );
    await pool.query(
      `INSERT INTO pit_stops (session_key, car_idx, driver_id, lap, entered_at, exited_at, duration_s, serviced)
       VALUES ($1,0,'A',4,$2,$3,38.5,true)`,
      [KEY, new Date(T0 + 30_000), new Date(T0 + 68_500)],
    );
  });

  it(`gives each lap to the stint that owns it, in lap included ${TestTypes.EXTERNAL}`, async () => {
    const snap = await buildSnapshot(pool, KEY, false, newSampleState());
    const lap = (n: number) => snap.laps.find((l) => l.carIdx === 0 && l.lap === n)!;
    expect(lap(4)).to.deep.include({ stintNo: 1, lapInStint: 4 });
    expect(lap(5)).to.deep.include({ stintNo: 2, lapInStint: 1 });
    expect(lap(6)).to.deep.include({ stintNo: 2, lapInStint: 2 });
    expect(lap(4).flags).to.deep.equal(['in_lap']);
    expect(lap(2).flags).to.deep.equal(['invalid']);
    expect(snap.pitStops[0]).to.include({ carIdx: 0, lap: 4, durationS: 38.5 });
  });

  it(`puts samples on the fractional-lap axis with gap to the car ahead, null where unknown ${TestTypes.EXTERNAL}`, async () => {
    await sample(0, 0, { lap: 2, dist: 0.25, pos: 1, gap: 0 });
    await sample(0, 1, { lap: 2, dist: 0.2, pos: 2, gap: 3 });
    await sample(1, 0, { lap: 2, dist: 0.35, pos: 1, gap: 0 });
    await sample(1, 1, { lap: 2, dist: 0.3, pos: 2, gap: null });
    await sample(2, 1, { lap: 2, dist: null, pos: 2, gap: 3 }); // no distance: dropped
    const snap = await buildSnapshot(pool, KEY, false, newSampleState());
    const car1 = snap.series.find((s) => s.carIdx === 1)!.points;
    expect(car1.map((p) => p.x)).to.deep.equal([2.2, 2.3]);
    expect(car1[0]).to.deep.include({ gapAhead: 3, aheadCarIdx: 0, position: 2 });
    expect(car1[1].gapAhead).to.equal(null);
    expect(car1[1].aheadCarIdx).to.equal(0);
    expect(snap.series.find((s) => s.carIdx === 0)!.points[0].gapAhead).to.equal(null);
  });

  it(`reads only new samples on a live rebuild and leaves the newest tick for the next one ${TestTypes.EXTERNAL}`, async () => {
    const state = newSampleState();
    await sample(0, 0, { lap: 1, dist: 0.1, pos: 1, gap: 0 });
    await sample(1, 0, { lap: 1, dist: 0.15, pos: 1, gap: 0 });
    let snap = await buildSnapshot(pool, KEY, true, state);
    // the newest tick may still be landing, so a live build stops one tick short
    expect(snap.series[0].points.map((p) => p.x)).to.deep.equal([1.1]);
    await sample(2, 0, { lap: 1, dist: 0.2, pos: 1, gap: 0 });
    snap = await buildSnapshot(pool, KEY, true, state);
    expect(snap.series[0].points.map((p) => p.x)).to.deep.equal([1.15]);
    snap = await buildSnapshot(pool, KEY, false, state); // ended: read everything
    // 1.1 and 1.15 share a 0.1-lap bucket, whose x is its last point's
    expect(snap.series[0].points.map((p) => p.x)).to.deep.equal([1.15, 1.2]);
  });

  it(`builds a rolled-up session's series from its stored points, the same as from the raw samples ${TestTypes.EXTERNAL}`, async () => {
    const ticks = [
      [{ lap: 2, dist: 0.85, pos: 1, gap: 0 }, { lap: 2, dist: 0.8, pos: 2, gap: 1.5 }],
      [{ lap: 2, dist: 0.95, pos: 1, gap: 0 }, { lap: 2, dist: 0.9, pos: 2, gap: 1.2 }],
      [{ lap: 2, dist: 0.02, pos: 1, gap: 0 }, { lap: 2, dist: 0.99, pos: 2, gap: 0.9 }],
      [{ lap: 3, dist: 0.08, pos: 2, gap: 0.2 }, { lap: 3, dist: 0.1, pos: 1, gap: 0 }],
      [{ lap: 3, dist: null, pos: 2, gap: 0.4 }, { lap: 3, dist: 0.16, pos: 1, gap: 0 }],
      [{ lap: 3, dist: 0.21, pos: 2, gap: 0.3 }, { lap: 3, dist: 0.24, pos: 1, gap: 0 }],
    ];
    for (const [t, cars] of ticks.entries()) for (const [c, v] of cars.entries()) await sample(t, c, v);
    const fromRaw = await buildSnapshot(pool, KEY, false, newSampleState());

    const rollupPool = new pg.Pool({ connectionString: DATABASE_URL });
    const rollup = new SampleRollup('unused', silent, { liveKeys: () => [] }, {}, () => rollupPool);
    await rollup.rollUp(KEY);
    await rollup.stop();
    await pool.query('DELETE FROM car_samples WHERE session_key = $1', [KEY]);
    const fromRollup = await buildSnapshot(pool, KEY, false, newSampleState());

    expect(fromRollup.series).to.deep.equal(fromRaw.series);
    for (const point of ['position', 'gap_ahead', 'gap_behind', 'gap_to_leader'] as const) {
      const req = { cars: [0, 1], drivers: [], point, axis: 'session' as const, scope: 'overall' as const };
      const slice = (snap: typeof fromRaw) => ({ ...sliceSnapshot(snap, req), builtAt: null });
      expect(slice(fromRollup), point).to.deep.equal(slice(fromRaw));
    }
  });

  it(`serves the previous snapshot as stale when a rebuild fails ${TestTypes.EXTERNAL}`, async () => {
    await sample(0, 0, { lap: 1, dist: 0.1, pos: 1, gap: 0 });
    const first = await service.refreshSession(KEY, false);
    expect(first.stale).to.equal(false);
    broken = true;
    const again = await service.refreshSession(KEY, false);
    expect(again.stale).to.equal(true);
    expect(again.laps).to.have.length(first.laps.length);
  });

  it(`fails when nothing was ever cached and the database is down ${TestTypes.EXTERNAL}`, async () => {
    broken = true;
    let threw = false;
    await service.refreshSession('never-seen', false).catch(() => (threw = true));
    expect(threw).to.equal(true);
  });
});
