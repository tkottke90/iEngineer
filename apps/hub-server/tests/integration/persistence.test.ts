/**
 * PostgreSQL integration: migrations apply to an empty database and the
 * writer stores sessions, laps, pit stops and samples queryable by session.
 *
 * Requires DATABASE_URL pointing at a DISPOSABLE database (tables are
 * dropped); skipped otherwise.
 *   DATABASE_URL=postgresql://… npm run test:integration -w apps/hub-server
 */
import { describe, it, before, after } from 'mocha';
import { expect } from 'chai';
import pg from 'pg';
import { cpSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drivingTimeByDriver } from '../../src/cars/queries.js';
import { runMigrations } from '../../src/db/client.js';
import { createPgWriter, applyRetention } from '../../src/persistence/pg-writer.js';
import { PersistenceQueue } from '../../src/persistence/queue.js';

const DATABASE_URL = process.env.DATABASE_URL;
const ALL_TABLES =
  'sessions, laps, pit_stops, telemetry_samples, car_occupancy, stints, car_incidents, car_samples, session_cars, metrics, engineer_events, overlay_files, overlays, overlay_style_files, overlay_styles, _migrations';

describe('PostgreSQL persistence', function () {
  this.timeout(20_000);
  let pool: pg.Pool;

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  });

  after(async () => {
    await pool?.end();
  });

  it('applies all migrations to an empty database, then is idempotent', async () => {
    const applied = await runMigrations(pool);
    expect(applied).to.deep.equal([
      '003_drop_engineer_events.sql',
      '004_telemetry.sql',
      '005_overlays.sql',
      '006_multi_driver.sql',
      '007_metrics.sql',
      '008_overlay_styles.sql',
      '009_metric_expose.sql',
    ]);
    expect(await runMigrations(pool)).to.deep.equal([]);
    const { rows } = await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
    );
    expect(rows.map((r) => r.table_name)).to.include.members([
      'sessions',
      'laps',
      'pit_stops',
      'telemetry_samples',
      'car_occupancy',
      'stints',
      'car_incidents',
      'car_samples',
      'session_cars',
      'metrics',
      'overlay_styles',
      'overlay_style_files',
    ]);
  });

  it('writes a session with laps, a pit stop and samples through the queue', async () => {
    const q = new PersistenceQueue(createPgWriter(pool));
    const key = 'it-9001:0';
    const t0 = Date.now() - 60_000;
    q.enqueue({
      kind: 'session_start',
      sessionKey: key,
      startedAt: t0,
      subSessionId: 9001,
      sessionId: 1,
      sessionNum: 0,
      trackName: 'Okayama',
      carName: 'MX-5',
      sessionType: 'Race',
    });
    for (let lap = 1; lap <= 3; lap++) {
      q.enqueue({
        kind: 'lap',
        record: {
          sessionKey: key,
          carIdx: 0,
          driverId: '841653',
          lap,
          lapTime: 90 + lap / 10,
          fuelStart: 30 - lap * 2,
          fuelEnd: 28 - lap * 2,
          fuelUsed: 2,
          validForFuel: lap > 1,
          validForPace: lap > 1,
          exclusions: lap === 1 ? ['partial'] : [],
          completedAt: t0 + lap * 90_000,
        },
      });
    }
    q.enqueue({
      kind: 'pit_stop',
      record: {
        sessionKey: key,
        carIdx: 0,
        driverId: '841653',
        lap: 3,
        enteredAt: t0 + 300_000,
        exitedAt: t0 + 330_000,
        durationS: 30,
        fuelBefore: 20,
        fuelAfter: 40,
        fuelAdded: 20,
        serviced: true,
        repairLeftAtEntry: 0,
        optRepairLeftAtEntry: 0,
      },
    });
    for (let i = 0; i < 5; i++) {
      q.enqueue({
        kind: 'sample',
        sample: {
          sessionKey: key,
          driverId: '841653',
          ts: t0 + i * 1000,
          sessionTime: i,
          lap: 1,
          lapDistPct: i / 10,
          speed: 50,
          gear: 4,
          rpm: 7000,
          throttle: 1,
          brake: 0,
          fuelLevel: 30,
          onPitRoad: false,
        },
      });
    }
    q.enqueue({ kind: 'session_end', sessionKey: key, endedAt: t0 + 400_000 });
    await q.flush();
    expect(q.stats()).to.include({ queued: 0, written: 11, healthy: true });

    const session = (await pool.query('SELECT * FROM sessions WHERE session_key = $1', [key]))
      .rows[0];
    expect(session.track_name).to.equal('Okayama');
    expect(session.ended_at).to.not.equal(null);
    const laps = (
      await pool.query(
        'SELECT lap, car_idx, driver_id, fuel_used, valid_for_fuel, exclusions FROM laps WHERE session_key = $1 ORDER BY lap',
        [key],
      )
    ).rows;
    expect(laps).to.have.length(3);
    expect(laps[0].exclusions).to.deep.equal(['partial']);
    expect(laps[1].valid_for_fuel).to.equal(true);
    expect(laps.map((l) => [l.car_idx, l.driver_id])).to.deep.equal(Array(3).fill([0, '841653']));
    const stops = (
      await pool.query('SELECT fuel_added, serviced FROM pit_stops WHERE session_key = $1', [key])
    ).rows;
    expect(stops).to.deep.equal([{ fuel_added: 20, serviced: true }]);
    const samples = (
      await pool.query('SELECT count(*)::int AS n FROM telemetry_samples WHERE session_key = $1', [
        key,
      ])
    ).rows[0];
    expect(samples.n).to.equal(5);

    // Re-delivery is harmless (upserts / ON CONFLICT DO NOTHING).
    q.enqueue({
      kind: 'lap',
      record: {
        sessionKey: key,
        carIdx: 0,
        driverId: '841653',
        lap: 2,
        lapTime: 91,
        fuelStart: 26,
        fuelEnd: 24,
        fuelUsed: 2,
        validForFuel: true,
        validForPace: true,
        exclusions: [],
        completedAt: t0,
      },
    });
    await q.flush();
    expect(q.stats().healthy).to.equal(true);
  });

  it('retention removes only samples older than the window', async () => {
    await pool.query(
      `INSERT INTO telemetry_samples (session_key, ts) VALUES ('old', now() - interval '40 days'), ('new', now())`,
    );
    await pool.query(
      `INSERT INTO car_samples (session_key, car_idx, ts) VALUES ('old', 3, now() - interval '40 days'), ('new', 3, now())`,
    );
    const deleted = await applyRetention(pool, 30);
    expect(deleted, 'one player sample and one car sample').to.equal(2);
    for (const table of ['telemetry_samples', 'car_samples']) {
      const { rows } = await pool.query(
        `SELECT session_key FROM ${table} WHERE session_key IN ('old','new')`,
      );
      expect(
        rows.map((r) => r.session_key),
        table,
      ).to.deep.equal(['new']);
    }
  });

  it('stores stints, occupancy, incidents, per-car laps, pit stops and samples', async () => {
    const q = new PersistenceQueue(createPgWriter(pool));
    const key = 'it-9002:0';
    const t0 = Date.now() - 120_000;
    const lap = (carIdx: number, n: number, driverId: string | null) =>
      ({
        kind: 'lap',
        record: {
          sessionKey: key,
          carIdx,
          driverId,
          lap: n,
          lapTime: 90 + carIdx,
          fuelStart: null,
          fuelEnd: null,
          fuelUsed: null,
          validForFuel: false,
          validForPace: true,
          exclusions: [],
          completedAt: t0 + n * 1000,
        },
      }) as const;
    const stint = (endedAt: number | null, reason: 'pit_entry' | null) =>
      ({
        kind: 'stint',
        sessionKey: key,
        carIdx: 7,
        stintNo: 1,
        driverId: 'u7',
        startedAt: t0,
        endedAt,
        startLap: 0,
        endLap: endedAt === null ? null : 12,
        laps: endedAt === null ? null : 12,
        closedReason: reason,
      }) as const;

    // The same lap number for two cars is two rows; the same lap twice in one
    // batch must not poison it (an upsert that sees one key twice errors).
    q.enqueue(lap(7, 1, 'u7'));
    q.enqueue(lap(8, 1, null));
    q.enqueue(lap(7, 1, 'u7b'));
    // A stint's open and close in one batch collapse to the close.
    q.enqueue(stint(null, null));
    q.enqueue(stint(t0 + 60_000, 'pit_entry'));
    q.enqueue({
      kind: 'occupancy',
      sessionKey: key,
      carIdx: 7,
      driverId: 'u7',
      driverName: 'Seven',
      startedAt: t0,
      endedAt: null,
      midStint: false,
    });
    q.enqueue({
      kind: 'incident',
      sessionKey: key,
      carIdx: 7,
      driverId: 'u7',
      ts: t0 + 5_000,
      lap: 2,
      delta: 2,
      source: 'driver',
    });
    q.enqueue({
      kind: 'pit_stop',
      record: {
        sessionKey: key,
        carIdx: 8,
        driverId: null,
        lap: 5,
        enteredAt: t0 + 30_000,
        exitedAt: t0 + 60_000,
        durationS: 30,
        fuelBefore: null,
        fuelAfter: null,
        fuelAdded: null,
        serviced: null,
        repairLeftAtEntry: null,
        optRepairLeftAtEntry: null,
      },
    });
    q.enqueue({
      kind: 'car_sample',
      sample: {
        sessionKey: key,
        carIdx: 7,
        driverId: 'u7',
        ts: t0,
        lap: 1,
        lapDistPct: 0.5,
        position: 4,
        classPosition: 2,
        gapToLeader: 12.5,
        onPitRoad: false,
        trackSurface: 3,
      },
    });
    await q.flush();
    expect(q.stats()).to.include({ queued: 0, healthy: true, dropped: 0 });

    const laps = (
      await pool.query(
        'SELECT car_idx, lap, driver_id FROM laps WHERE session_key = $1 ORDER BY car_idx',
        [key],
      )
    ).rows;
    expect(laps).to.deep.equal([
      { car_idx: 7, lap: 1, driver_id: 'u7b' },
      { car_idx: 8, lap: 1, driver_id: null },
    ]);
    const stints = (await pool.query('SELECT * FROM stints WHERE session_key = $1', [key])).rows;
    expect(stints).to.have.length(1);
    expect(stints[0]).to.include({ car_idx: 7, stint_no: 1, laps: 12, closed_reason: 'pit_entry' });
    expect(stints[0].ended_at).to.not.equal(null);

    // The occupant leaves later: the open row is closed in place, not duplicated.
    q.enqueue({
      kind: 'occupancy',
      sessionKey: key,
      carIdx: 7,
      driverId: 'u7',
      driverName: 'Seven',
      startedAt: t0,
      endedAt: t0 + 60_000,
      midStint: true,
    });
    await q.flush();
    const occ = (await pool.query('SELECT * FROM car_occupancy WHERE session_key = $1', [key]))
      .rows;
    expect(occ).to.have.length(1);
    expect(occ[0].ended_at).to.not.equal(null);
    expect(occ[0].mid_stint).to.equal(true);

    const stop = (
      await pool.query('SELECT car_idx, serviced FROM pit_stops WHERE session_key = $1', [key])
    ).rows;
    expect(stop).to.deep.equal([{ car_idx: 8, serviced: null }]);
    const inc = (
      await pool.query('SELECT delta, source FROM car_incidents WHERE session_key = $1', [key])
    ).rows;
    expect(inc).to.deep.equal([{ delta: 2, source: 'driver' }]);
    const cs = (
      await pool.query('SELECT position, gap_to_leader FROM car_samples WHERE session_key = $1', [
        key,
      ])
    ).rows;
    expect(cs).to.deep.equal([{ position: 4, gap_to_leader: 12.5 }]);

    // Re-delivery of all of it is harmless.
    q.enqueue(stint(t0 + 60_000, 'pit_entry'));
    q.enqueue(lap(8, 1, null));
    await q.flush();
    expect(q.stats().healthy).to.equal(true);
  });

  it('sums driving time per driver, counting an open occupancy up to the given time', async () => {
    await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
    await runMigrations(pool);
    const t0 = Date.parse('2026-01-01T12:00:00Z');
    const at = (s: number) => new Date(t0 + s * 1000);
    const occ = (id: string | null, from: number, to: number | null) =>
      pool.query(
        `INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at, ended_at)
         VALUES ('dt:0', 5, $1, $2, $3, $4)`,
        [id, id && `Driver ${id}`, at(from), to === null ? null : at(to)],
      );
    await occ('a', 0, 600);
    await occ('b', 600, 1200);
    await occ('a', 1200, 1500);
    await occ(null, 1500, 1560);
    await occ('b', 1560, null);
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at) VALUES
         ('dt:0', 5, 1, 'a', $1), ('dt:0', 5, 2, 'b', $1), ('dt:0', 5, 3, 'a', $1)`,
      [at(0)],
    );
    await pool.query(
      `INSERT INTO laps (session_key, car_idx, lap, driver_id, valid_for_fuel, valid_for_pace, completed_at)
       VALUES ('dt:0', 5, 1, 'a', false, true, $1), ('dt:0', 5, 2, 'b', false, true, $1),
              ('dt:0', 5, 3, 'a', false, true, $1)`,
      [at(0)],
    );
    // Another car's rows must not leak in.
    await pool.query(
      `INSERT INTO car_occupancy (session_key, car_idx, driver_id, started_at) VALUES ('dt:0', 6, 'a', $1)`,
      [at(0)],
    );

    const rows = await drivingTimeByDriver(pool, 'dt:0', 5, at(2000));
    expect(rows.map((r) => [r.driverId, r.seconds, r.stints, r.laps])).to.deep.equal([
      ['b', 600 + 440, 1, 1],
      ['a', 600 + 300, 2, 2],
      [null, 60, 0, 0],
    ]);
    expect(rows[0].driverName).to.equal('Driver b');
  });

  it('migrates rows written before multi-driver tracking to car_idx -1', async () => {
    await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
    const old = mkdtempSync(join(tmpdir(), 'ieng-migrations-'));
    mkdirSync(old, { recursive: true });
    for (const f of ['003_drop_engineer_events.sql', '004_telemetry.sql', '005_overlays.sql']) {
      cpSync(join(import.meta.dirname, '../../migrations', f), join(old, f));
    }
    expect(await runMigrations(pool, old)).to.have.length(3);
    await pool.query(
      `INSERT INTO laps (session_key, lap, lap_time, valid_for_fuel, valid_for_pace, completed_at)
       VALUES ('legacy', 1, 90, true, true, now()), ('legacy', 2, 91, true, true, now())`,
    );
    await pool.query(
      `INSERT INTO pit_stops (session_key, lap, entered_at, exited_at, duration_s, serviced)
       VALUES ('legacy', 2, now() - interval '1 min', now(), 30, true)`,
    );
    expect(await runMigrations(pool)).to.deep.equal([
      '006_multi_driver.sql',
      '007_metrics.sql',
      '008_overlay_styles.sql',
      '009_metric_expose.sql',
    ]);

    const laps = (
      await pool.query(`SELECT car_idx, driver_id FROM laps WHERE session_key = 'legacy'`)
    ).rows;
    expect(laps).to.deep.equal([
      { car_idx: -1, driver_id: null },
      { car_idx: -1, driver_id: null },
    ]);
    const stops = (
      await pool.query(`SELECT car_idx, serviced FROM pit_stops WHERE session_key = 'legacy'`)
    ).rows;
    expect(stops).to.deep.equal([{ car_idx: -1, serviced: true }]);

    // The new keys allow the same lap for a second car, and new writes must name a car.
    await pool.query(
      `INSERT INTO laps (session_key, car_idx, lap, valid_for_fuel, valid_for_pace, completed_at)
       VALUES ('legacy', 3, 1, false, true, now())`,
    );
    let err: { code?: string } | null = null;
    try {
      await pool.query(
        `INSERT INTO laps (session_key, lap, valid_for_fuel, valid_for_pace, completed_at) VALUES ('legacy', 9, true, true, now())`,
      );
    } catch (e) {
      err = e as { code?: string };
    }
    expect(err?.code, 'not-null violation: no silent default car').to.equal('23502');
  });

  it('keeps data queued while the database is unreachable', async () => {
    const dead = new pg.Pool({
      connectionString: 'postgresql://x:y@127.0.0.1:1/none',
      connectionTimeoutMillis: 500,
    });
    dead.on('error', () => {});
    const q = new PersistenceQueue(createPgWriter(dead));
    q.enqueue({ kind: 'session_end', sessionKey: 'k', endedAt: 1 });
    await q.flush();
    expect(q.stats()).to.include({ queued: 1, healthy: false, dropped: 0 });
    await dead.end();
  });
});
