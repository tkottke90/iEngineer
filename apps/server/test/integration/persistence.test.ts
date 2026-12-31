/**
 * PostgreSQL integration, ported from apps/hub-server/tests/integration/persistence.test.ts: the Prisma migrations
 * create the pipeline tables in an empty database, and the writer stores sessions, laps, pit stops, samples and the
 * per-car rows, queryable by session.
 *
 * It drops every contract table and Prisma's migration record (the `prisma` schema) before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset, so `npm test` stays hermetic. DATABASE_URL and the
 * `database` config are deliberately not read: they point at the live database.
 *
 *   createdb iracing_engineer_test
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/persistence.test.ts
 *
 * The tables come from the Prisma migrations, applied from apps/server with
 *   DATABASE_URL=$DATABASE_TEST_URL npx prisma db migrate --db $DATABASE_TEST_URL --no-advance-ref --yes
 * `--db` and the overridden DATABASE_URL both point the CLI at the test database (prisma.config.ts reads DATABASE_URL,
 * and dotenv does not override a variable that is already set); `--no-advance-ref` leaves migrations/app/refs alone.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import pg from 'pg';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import { createPgWriter, applyRetention } from '../../src/utils/pg-writer.utils.js';
import { PersistenceQueue } from '../../src/entities/persistence-queue.js';
import { drivingTimeByDriver } from '../../src/entities/car-queries.js';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from '../../src/prisma/contract.d.js';
import type { Db } from '../../src/prisma/db.js';
import { RaceEventsDao } from '../../src/dao/race-events.dao.js';
import { LapsDao } from '../../src/dao/laps.dao.js';
import { MAX_SESSION_LAPS } from '@iracing-engineer/types';
import { FuelSettingsDao } from '../../src/dao/fuel-settings.dao.js';
import { StopsDao } from '../../src/dao/stops.dao.js';
import { createSessionsRouter } from '../../src/handlers/sessions.js';
import { asUser, callRouter } from '../helpers/router-harness.js';
import type { PersistRecord } from '../../src/types/persist-records.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

/** Drop every table the contract owns and Prisma's marker schema, leaving the database empty. */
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

describe('PostgreSQL persistence', function () {
  this.timeout(60_000);
  let pool: pg.Pool;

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

  it(`should create every pipeline table from the Prisma migrations ${TestTypes.EXTERNAL}`, async () => {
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
      'race_events',
    ]);
  });

  it(`should write a session with laps, a pit stop and samples through the queue ${TestTypes.EXTERNAL}`, async () => {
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
          carIdx: 0,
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

  it(`should fill in a session's identity from a later session_start without losing what it has ${TestTypes.EXTERNAL}`, async () => {
    const write = createPgWriter(pool);
    const key = 'it-upsert:0';
    const t0 = Date.now() - 60_000;
    await write([
      {
        kind: 'session_start',
        sessionKey: key,
        startedAt: t0,
        subSessionId: 9100,
        sessionId: null,
        sessionNum: 0,
        trackName: 'Okayama',
        carName: 'MX-5',
        sessionType: 'Race',
      },
    ]);
    // A resumed session: later start, the session id now known, no track name.
    await write([
      {
        kind: 'session_start',
        sessionKey: key,
        startedAt: t0 + 30_000,
        subSessionId: 9100,
        sessionId: 77,
        sessionNum: 0,
        trackName: null,
        carName: 'MX-5',
        sessionType: 'Race',
      },
    ]);

    const { rows } = await pool.query(
      'SELECT session_id, track_name, extract(epoch from started_at) * 1000 AS started_ms FROM sessions WHERE session_key = $1',
      [key],
    );
    // A bigint column: the raw driver gives it as text.
    expect(Number(rows[0].session_id)).to.equal(77);
    expect(rows[0].track_name).to.equal('Okayama');
    expect(Math.round(Number(rows[0].started_ms))).to.equal(t0);
  });

  it(`should remove only samples older than the window on retention ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(
      `INSERT INTO telemetry_samples (session_key, car_idx, ts) VALUES ('old', 0, now() - interval '40 days'), ('new', 0, now())`,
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

  it(`should store stints, occupancy, incidents, per-car laps, pit stops and samples ${TestTypes.EXTERNAL}`, async () => {
    const q = new PersistenceQueue(createPgWriter(pool));
    const key = 'it-9002:0';
    const t0 = Date.now() - 120_000;
    const lap = (carIdx: number, n: number, driverId: string | null): PersistRecord => ({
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
    });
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

  it(`should sum driving time per driver, counting an open occupancy up to the given time ${TestTypes.EXTERNAL}`, async () => {
    await dropAll(pool);
    migrate(DATABASE_URL!);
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

  it(`should refuse a lap that does not name a car ${TestTypes.EXTERNAL}`, async () => {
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

  it(`should store race events through the queue and page through them by type, car and cursor ${TestTypes.EXTERNAL}`, async () => {
    const q = new PersistenceQueue(createPgWriter(pool));
    const key = 'it-9100:0';
    const t0 = Date.now() - 60_000;
    const event = (ts: number, type: string, carIdx: number | null) =>
      ({
        kind: 'race_event',
        sessionKey: key,
        ts,
        type,
        sessionTime: 100 + ts - t0,
        lap: 2,
        lapDistPct: 0.5,
        carIdx,
        payload: carIdx === null ? {} : { carIdx },
      }) as const;
    q.enqueue(event(t0, 'session:flag_yellow', null));
    q.enqueue(event(t0 + 1, 'competitor:status_change', 4));
    q.enqueue(event(t0 + 2, 'competitor:pit_entry', 4));
    q.enqueue(event(t0 + 3, 'hero:status_change', 1));
    q.enqueue({ ...event(t0, 'session:flag_yellow', null), sessionKey: 'other:0' });
    await q.flush();

    const db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL!,
    }) as unknown as Db;
    // An admin sees every session, so the route's access check needs no bindings here.
    const app = {
      dao: { raceEvents: RaceEventsDao.createInstance(db) },
      config: { getSection: () => ({ adminGroup: 'admins' }) },
    };
    const admin = asUser({ id: 1, displayName: 'Admin', groups: ['admins'] });
    const router = createSessionsRouter({ requireUser: admin }) as unknown as Parameters<
      typeof callRouter
    >[0];
    const get = async (query: Record<string, unknown> = {}) => {
      const { body } = await callRouter(router, app, 'GET', `/${encodeURIComponent(key)}/events`, {
        query,
      });
      return body as {
        events: Array<{ type: string; carIdx: number | null; payload: unknown }>;
        next: string | null;
      };
    };

    const all = await get();
    expect(all.events.map((e) => e.type)).to.deep.equal([
      'session:flag_yellow',
      'competitor:status_change',
      'competitor:pit_entry',
      'hero:status_change',
    ]);
    expect(all.events[1]).to.deep.include({ carIdx: 4, payload: { carIdx: 4 } });

    const byPrefixAndType = await get({ type: 'competitor:,hero:status_change' });
    expect(byPrefixAndType.events.map((e) => e.type)).to.deep.equal([
      'competitor:status_change',
      'competitor:pit_entry',
      'hero:status_change',
    ]);

    const byCar = await get({ carIdx: '4' });
    expect(byCar.events.map((e) => e.type)).to.deep.equal([
      'competitor:status_change',
      'competitor:pit_entry',
    ]);

    const first = await get({ limit: '3' });
    const rest = await get({ limit: '3', after: first.next });
    expect(first.events).to.have.length(3);
    expect(rest.events.map((e) => e.type)).to.deep.equal(['hero:status_change']);
    expect(rest.next).to.equal(null);

    await db.runtime().close();
  });

  it(`should read one car's laps and stints, with drivers' names, capped at the newest laps ${TestTypes.EXTERNAL}`, async () => {
    const key = 'laps-it:0';
    const at = new Date(Date.now() - 3_600_000);
    await pool.query(
      `INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at) VALUES
         ($1, 12, '900001', 'J. Hayes', $2), ($1, 12, '900002', 'Alex Moreau', $2 + interval '1 hour'),
         ($1, 12, '900001', 'Jordan Hayes', $2 + interval '2 hours')`,
      [key, at],
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, start_lap, end_lap) VALUES
         ($1, 12, 1, '900001', $2, 1, 2), ($1, 12, 2, '900002', $2, 3, NULL)`,
      [key, at],
    );
    await pool.query(
      `INSERT INTO laps (session_key, car_idx, lap, lap_time, fuel_used, valid_for_fuel, valid_for_pace, exclusions,
         completed_at, driver_id) VALUES
         ($1, 12, 1, 130.2, NULL, false, false, '{out_lap,pit_road}', $2, '900001'),
         ($1, 12, 2, 125.1, 3.05, true, true, '{}', $2, '900001'),
         ($1, 12, 3, NULL, 3.15, true, false, '{outlier}', $2, '900002'),
         ($1, 7, 1, 124.0, 3.0, true, true, '{}', $2, '900009')`,
      [key, at],
    );
    const db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL!,
    }) as unknown as Db;
    const dao = LapsDao.createInstance(db);

    const result = await dao.forCar(key, 12);

    expect(result.laps.map((l) => [l.lap, l.lapTime, l.fuelUsed, l.exclusions])).to.deep.equal([
      [1, 130.2, null, ['out_lap', 'pit_road']],
      [2, 125.1, 3.05, []],
      [3, null, 3.15, ['outlier']],
    ]);
    expect(result.stints).to.deep.equal([
      { stintNo: 1, driverId: '900001', driverName: 'Jordan Hayes', startLap: 1, endLap: 2 },
      { stintNo: 2, driverId: '900002', driverName: 'Alex Moreau', startLap: 3, endLap: null },
    ]);

    // Past the cap, the oldest laps and the stint that held only them are left out.
    const long = 'laps-cap-it:0';
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, started_at, start_lap, end_lap) VALUES
         ($1, 12, 1, $2, 1, 5), ($1, 12, 2, $2, 6, NULL)`,
      [long, at],
    );
    await pool.query(
      `INSERT INTO laps (session_key, car_idx, lap, valid_for_fuel, valid_for_pace, completed_at)
       SELECT $1, 12, n, true, true, $2 FROM generate_series(1, $3::int) AS n`,
      [long, at, MAX_SESSION_LAPS + 5],
    );

    const capped = await dao.forCar(long, 12);

    expect(capped.laps).to.have.length(MAX_SESSION_LAPS);
    expect(capped.laps[0].lap).to.equal(6);
    expect(capped.stints.map((s) => s.stintNo)).to.deep.equal([2]);

    await db.runtime().close();
  });

  it(`should find a car by number in the event's earlier sessions ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(
      `INSERT INTO sessions (session_key, session_type, started_at)
       VALUES ('it-9100:0', 'Practice', now()), ('it-9100:2', 'Race', now())`,
    );
    await pool.query(
      `INSERT INTO session_cars (session_key, car_idx, car_number, team_name)
       VALUES ('it-9100:0', 9, '14', 'Ours'), ('it-9100:0', 3, '15', 'Ours'), ('it-9100:2', 3, '14', 'Ours')`,
    );
    const db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL!,
    }) as unknown as Db;
    const dao = LapsDao.createInstance(db);

    expect(await dao.earlierCars('it-9100:2', 3)).to.deep.equal([
      { sessionKey: 'it-9100:0', sessionNum: 0, sessionType: 'Practice', carIdx: 9 },
    ]);
    expect(await dao.earlierCars('it-9100:2', 4)).to.equal(null);

    await db.runtime().close();
  });

  it(`should read back a car's stints, stops and marks, and keep one typed-in last stop ${TestTypes.EXTERNAL}`, async () => {
    const db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL!,
    }) as unknown as Db;
    const dao = StopsDao.createInstance(db);
    const { Stints, PitStops } = db.orm.public;
    const at = new Date('2026-06-01T12:00:00Z');
    await Stints.create({
      sessionKey: 'stops:0',
      carIdx: 3,
      stintNo: 1,
      driverId: null,
      startedAt: at,
      endedAt: at,
      startLap: 0,
      endLap: 24,
      laps: 24,
      closedReason: 'pit_entry',
    });
    await PitStops.create({
      sessionKey: 'stops:0',
      carIdx: 3,
      driverId: null,
      lap: 24,
      enteredAt: at,
      exitedAt: at,
      durationS: 45,
      fuelBefore: null,
      fuelAfter: null,
      fuelAdded: null,
      serviced: null,
      repairLeftAtEntry: null,
      optRepairLeftAtEntry: null,
    });
    await dao.setMark('stops:0', 3, 10, { lap: 10, mark: 'entered', litres: null }, 'Jane');
    await dao.setMark('stops:0', 3, 12, { lap: 12, mark: 'entered', litres: null }, 'Jane');
    await dao.setMark('stops:0', 3, 24, { lap: 24, mark: 'splash', litres: 12 }, 'Jane');
    await dao.setMark('stops:0', 3, 30, { lap: 30, mark: 'none', litres: null }, 'Jane');
    await dao.setMark('stops:0', 3, 30, null, 'Jane');

    const got = await dao.history('stops:0', 3);
    expect(got.stints).to.deep.equal([
      { stintNo: 1, startLap: 0, endLap: 24, closedReason: 'pit_entry' },
    ]);
    expect([...got.stopDurations]).to.deep.equal([[24, 45]]);
    expect([...got.marks.keys()].sort((a, b) => a - b)).to.deep.equal([12, 24]);
    expect(got.marks.get(24)).to.deep.equal({ lap: 24, mark: 'splash', litres: 12 });
    expect(got.earlier).to.deep.equal({ fuelPerLap: null, lapTime: null });
    await db.runtime().close();
  });

  it(`should store and replace fuel settings per car and track ${TestTypes.EXTERNAL}`, async () => {
    const db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL!,
    }) as unknown as Db;
    const dao = FuelSettingsDao.createInstance(db);

    expect(await dao.get('Dallara P217 LMP2', 'daytona 2011 road')).to.equal(null);
    await dao.upsert(
      'Dallara P217 LMP2',
      'daytona 2011 road',
      { fuelPerLap: 2.41, stopFill: null },
      'Jane Racer',
    );
    await dao.upsert('Dallara P217 LMP2', 'spa 2024 gp', { fuelPerLap: 3.1, stopFill: 60 }, null);
    const replaced = await dao.upsert(
      'Dallara P217 LMP2',
      'daytona 2011 road',
      { fuelPerLap: 2.5, stopFill: 50 },
      'Sam',
    );

    expect(replaced).to.deep.include({ fuelPerLap: 2.5, stopFill: 50, updatedBy: 'Sam' });
    expect(await dao.get('Dallara P217 LMP2', 'daytona 2011 road')).to.deep.include({
      fuelPerLap: 2.5,
      stopFill: 50,
    });
    expect(await dao.get('Dallara P217 LMP2', 'spa 2024 gp')).to.deep.include({
      fuelPerLap: 3.1,
      stopFill: 60,
    });

    await db.runtime().close();
  });

  it(`should keep data queued while the database is unreachable ${TestTypes.EXTERNAL}`, async () => {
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
