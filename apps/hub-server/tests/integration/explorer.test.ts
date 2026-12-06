/**
 * The session explorer's snapshot against real PostgreSQL: stint ownership,
 * fractional x, gap to the car ahead, null as a gap, incremental reads of a live
 * session, and a stale snapshot instead of a failure when the database goes away.
 *
 * Requires DATABASE_URL pointing at a DISPOSABLE database; skipped otherwise.
 */
import { describe, it, before, after, beforeEach } from 'mocha';
import { expect } from 'chai';
import pg from 'pg';
import { runMigrations } from '../../src/db/client.js';
import { buildSnapshot, newSampleState } from '../../src/explorer/build.js';
import { clearExplorerCache, refreshSession } from '../../src/explorer/cache.js';

const DATABASE_URL = process.env.DATABASE_URL;
const KEY = 'explorer-1:0';
const T0 = 1_700_000_000_000;
const ALL_TABLES =
  'sessions, laps, pit_stops, telemetry_samples, car_occupancy, stints, car_incidents, car_samples, session_cars, metrics, engineer_events, overlay_files, overlays, _migrations';

describe('session explorer (PostgreSQL)', function () {
  this.timeout(30_000);
  let pool: pg.Pool;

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
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
    await runMigrations(pool);
  });
  after(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE sessions, laps, stints, car_samples, session_cars, car_occupancy, pit_stops`,
    );
    clearExplorerCache();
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

  it('gives each lap to the stint that owns it, in lap included', async () => {
    const snap = await buildSnapshot(pool, KEY, false, newSampleState());
    const lap = (n: number) => snap.laps.find((l) => l.carIdx === 0 && l.lap === n)!;
    expect(lap(4)).to.deep.include({ stintNo: 1, lapInStint: 4 });
    expect(lap(5)).to.deep.include({ stintNo: 2, lapInStint: 1 });
    expect(lap(6)).to.deep.include({ stintNo: 2, lapInStint: 2 });
    expect(lap(4).flags).to.deep.equal(['in_lap']);
    expect(lap(2).flags).to.deep.equal(['invalid']);
    expect(snap.pitStops[0]).to.include({ carIdx: 0, lap: 4, durationS: 38.5 });
  });

  it('puts samples on the fractional-lap axis with gap to the car ahead, null where unknown', async () => {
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

  it('reads only new samples on a live rebuild and leaves the newest tick for the next one', async () => {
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

  it('serves the previous snapshot as stale when a rebuild fails', async () => {
    await sample(0, 0, { lap: 1, dist: 0.1, pos: 1, gap: 0 });
    const first = await refreshSession(pool, KEY, false);
    expect(first.stale).to.equal(false);
    const broken = {
      query: () => Promise.reject(new Error('connection terminated')),
    } as unknown as pg.Pool;
    const again = await refreshSession(broken, KEY, false);
    expect(again.stale).to.equal(true);
    expect(again.laps).to.have.length(first.laps.length);
  });

  it('fails when nothing was ever cached and the database is down', async () => {
    const broken = { query: () => Promise.reject(new Error('down')) } as unknown as pg.Pool;
    let threw = false;
    await refreshSession(broken, 'never-seen', false).catch(() => (threw = true));
    expect(threw).to.equal(true);
  });
});
