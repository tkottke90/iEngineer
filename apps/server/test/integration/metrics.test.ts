/**
 * Metrics against real PostgreSQL, ported from apps/hub-server/tests/integration/metrics.test.ts: built-ins, filters,
 * windows, "no data", the open stint, CRUD, persistence across a pool restart, and the HTTP API (Express here, with
 * the server's error format).
 *
 * It drops every contract table and Prisma's migration record (the `prisma` schema) before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset, so `npm test` stays hermetic. The tables come from the
 * Prisma migrations, applied as in test/integration/persistence.test.ts.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/metrics.test.ts
 */
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import path from 'node:path';
import { expect } from 'chai';
import express from 'express';
import pg from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import { createPgWriter } from '../../src/utils/pg-writer.utils.js';
import { PersistenceQueue } from '../../src/entities/persistence-queue.js';
import { BUILTINS } from '../../src/entities/metrics/builtins.js';
import { evaluate, evaluateSeries } from '../../src/entities/metrics/evaluate.js';
import {
  cloneMetric,
  createMetric,
  deleteMetric,
  getMetric,
  listMetrics,
  seedBuiltins,
  updateMetric,
} from '../../src/entities/metrics/store.js';
import { MetricsService } from '../../src/entities/metrics/metrics-service.js';
import { SampleRollup } from '../../src/entities/retention/sample-rollup.js';
import { createMetricsRouter } from '../../src/handlers/metrics.js';
import { error_middleware } from '../../src/middleware/error_handler.js';
import { MetricError, isMetricError } from '../../src/types/metrics.js';
import type { MetricDefinition } from '../../src/types/metrics.js';
import { validateDefinition } from '../../src/utils/metrics-validate.utils.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const KEY = 'metrics-1:0';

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

const def = (
  d: Partial<MetricDefinition> & Pick<MetricDefinition, 'source' | 'field' | 'aggregation'>,
) => {
  const r = validateDefinition({ filter: {}, window: { kind: 'all' }, ...d });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.def;
};
const builtin = (name: string) => BUILTINS.find((b) => b.name === name)!.definition;
const silentLogger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
} as unknown as NamespacedLogger;

describe('metrics (PostgreSQL)', function () {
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
    await pool.query(
      `INSERT INTO users (id, sub, "displayName", public_id) VALUES (1, 'u1', 'One', 'p1'), (2, 'u2', 'Two', 'p2')`,
    );
    await seed();
  });

  after(async () => {
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  /**
   * Car 0 is the team car, laid out as the simulator writes it: driver A drove
   * stint 1 (laps 1 to 3, ended at the pit entry, so `end_lap` is 3), lap 4 is
   * the in lap, and driver B is in stint 2 (opened at `start_lap` 4, still open;
   * lap 5 is the out lap). Cars 1 and 2 are rivals in classes 1 and 2.
   */
  async function seed(): Promise<void> {
    const q = new PersistenceQueue(createPgWriter(pool));
    for (const [carIdx, classId, name, number] of [
      [0, 1, 'GT3', '7'],
      [1, 1, 'GT3', '8'],
      [2, 2, 'GTP', '9'],
    ] as const) {
      q.enqueue({
        kind: 'session_car',
        sessionKey: KEY,
        carIdx,
        carClassId: classId,
        carClassName: name,
        carNumber: number,
        teamName: `Team ${number}`,
      });
    }
    await q.flush();
    expect(q.stats().healthy).to.equal(true);

    const lap = (
      carIdx: number,
      n: number,
      driver: string,
      time: number,
      pace: boolean,
      fuel: number | null,
    ) =>
      pool.query(
        `INSERT INTO laps (session_key, car_idx, driver_id, lap, lap_time, fuel_used, valid_for_fuel,
                           valid_for_pace, exclusions, completed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}', now() - make_interval(secs => $9))`,
        [KEY, carIdx, driver, n, time, fuel, fuel !== null, pace, 1000 - n * 10],
      );
    await lap(0, 1, 'A', 90, true, 2);
    await lap(0, 2, 'A', 92, true, 2);
    await lap(0, 3, 'A', 94, true, 2);
    await lap(0, 4, 'A', 100, false, 2); // in lap
    await lap(0, 5, 'B', 96, false, 2); // out lap
    await lap(0, 6, 'B', 93, true, 2);
    await lap(0, 7, 'B', 95, true, 2);
    await lap(1, 1, 'R', 100, true, null);
    await lap(1, 2, 'R', 101, true, null);
    await lap(2, 1, 'S', 80, true, null);
    await lap(2, 2, 'S', 81, true, null);

    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, start_lap, end_lap, laps)
       VALUES ($1, 0, 1, 'A', now() - interval '2 hours', now() - interval '1 hour', 0, 3, 3),
              ($1, 0, 2, 'B', now() - interval '10 minutes', NULL, 4, NULL, NULL)`,
      [KEY],
    );
    await pool.query(
      `INSERT INTO pit_stops (session_key, car_idx, driver_id, lap, entered_at, exited_at, duration_s)
       VALUES ($1, 0, 'A', 3, now() - interval '70 minutes', now() - interval '69 minutes', 25),
              ($1, 0, 'B', 6, now() - interval '30 minutes', now() - interval '29 minutes', 35),
              ($1, 1, 'R', 3, now() - interval '70 minutes', now() - interval '69 minutes', 40)`,
      [KEY],
    );
    await pool.query(
      `INSERT INTO telemetry_samples (session_key, car_idx, ts, driver_id, speed)
       VALUES ($1, 0, now() - interval '3 seconds', 'A', 100), ($1, 0, now() - interval '2 seconds', 'A', 200)`,
      [KEY],
    );
    await pool.query(
      `INSERT INTO car_samples (session_key, car_idx, ts, driver_id, position)
       VALUES ($1, 1, now() - interval '15 seconds', 'R', 3), ($1, 1, now() - interval '10 seconds', 'R', 4),
              ($1, 1, now() - interval '5 seconds', 'R', 5)`,
      [KEY],
    );
    await pool.query(
      `INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at)
       VALUES ($1, 0, 'A', 'Alice', now() - interval '2 hours'), ($1, 0, 'B', 'Bob', now() - interval '10 minutes')`,
      [KEY],
    );
  }

  describe('class storage', () => {
    it(`stores each car once and updates it in place ${TestTypes.EXTERNAL}`, async () => {
      const q = new PersistenceQueue(createPgWriter(pool));
      q.enqueue({
        kind: 'session_car',
        sessionKey: KEY,
        carIdx: 2,
        carClassId: 2,
        carClassName: 'GTP',
        carNumber: '9',
        teamName: 'Team 9',
      });
      await q.flush();
      const { rows } = await pool.query(
        'SELECT car_idx, car_class_id, car_class_name FROM session_cars WHERE session_key = $1 ORDER BY car_idx',
        [KEY],
      );
      expect(rows).to.deep.equal([
        { car_idx: 0, car_class_id: 1, car_class_name: 'GT3' },
        { car_idx: 1, car_class_id: 1, car_class_name: 'GT3' },
        { car_idx: 2, car_class_id: 2, car_class_name: 'GTP' },
      ]);
    });
  });

  describe('evaluate', () => {
    const ev = (d: MetricDefinition, target = {}) => evaluate(pool, KEY, d, target);

    it(`average lap time skips in and out laps ${TestTypes.EXTERNAL}`, async () => {
      expect(await ev(builtin('Average lap time'), { carIdx: 0 })).to.deep.equal({
        value: 92.8,
        samples: 5,
        partial: false,
        status: 'ok',
      });
    });

    it(`best lap ${TestTypes.EXTERNAL}`, async () => {
      expect((await ev(builtin('Best lap'), { carIdx: 0 })).value).to.equal(90);
      expect((await ev(builtin('Best lap'), { carIdx: 1 })).value).to.equal(100);
    });

    it(`per driver ${TestTypes.EXTERNAL}`, async () => {
      expect(await ev(builtin('Average lap time'), { driverId: 'A' })).to.include({
        value: 92,
        samples: 3,
      });
      expect(await ev(builtin('Average lap time'), { driverId: 'B' })).to.include({
        value: 94,
        samples: 2,
      });
    });

    it(`stint average is the open stint, and says so ${TestTypes.EXTERNAL}`, async () => {
      expect(await ev(builtin('Stint average'), { carIdx: 0 })).to.deep.equal({
        value: 94,
        samples: 2,
        partial: true,
        status: 'ok',
      });
    });

    it(`the last stint of a driver is the last stint that driver drove ${TestTypes.EXTERNAL}`, async () => {
      expect(await ev(builtin('Stint average'), { driverId: 'A' })).to.deep.equal({
        value: 92,
        samples: 3,
        partial: false,
        status: 'ok',
      });
    });

    it(`gives the in lap to the stint it ended, and the out lap to the next ${TestTypes.EXTERNAL}`, async () => {
      const all = (stint: number) =>
        def({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'count',
          filter: { stint, validForPace: null },
        });
      expect(await ev(all(1), { carIdx: 0 })).to.include({ value: 4, samples: 4 }); // laps 1 to 4
      expect(await ev(all(2), { carIdx: 0 })).to.include({ value: 3, samples: 3 }); // laps 5 to 7
    });

    it(`a numbered stint ${TestTypes.EXTERNAL}`, async () => {
      const d = def({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'max',
        filter: { stint: 1, validForPace: null },
      });
      expect((await ev(d, { carIdx: 0 })).value).to.equal(100);
    });

    it(`pit time ${TestTypes.EXTERNAL}`, async () => {
      expect(await ev(builtin('Pit time'), { carIdx: 0 })).to.include({ value: 30, samples: 2 });
      expect((await ev(builtin('Pit time'), { carIdx: 1 })).value).to.equal(40);
    });

    it("reports no data for a rival's fuel, never zero", async () => {
      const d = def({ source: 'laps', field: 'fuel_used', aggregation: 'avg' });
      expect(await ev(d, { carIdx: 0 })).to.include({ value: 2, status: 'ok' });
      expect(await ev(d, { carIdx: 1 })).to.deep.equal({
        value: null,
        samples: 0,
        partial: false,
        status: 'no_data',
      });
    });

    it(`reports no data for rich telemetry of a driver that has none, and for a missing car ${TestTypes.EXTERNAL}`, async () => {
      const d = def({ source: 'telemetry_samples', field: 'speed', aggregation: 'avg' });
      expect(await ev(d, { driverId: 'A' })).to.include({ value: 150, samples: 2 });
      expect((await ev(d, { driverId: 'R' })).status).to.equal('no_data');
      expect((await ev(builtin('Best lap'), { carIdx: 99 })).status).to.equal('no_data');
    });

    it(`filters by class, on any car ${TestTypes.EXTERNAL}`, async () => {
      const gt3 = def({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        filter: { carClass: 1 },
      });
      const gtp = def({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        filter: { carClass: 2 },
      });
      expect(await ev(gt3)).to.include({ value: 95, samples: 7 });
      expect(await ev(gtp)).to.include({ value: 80.5, samples: 2 });
      expect((await evaluate(pool, 'other-session', gt3)).status).to.equal('no_data');
    });

    it(`takes the newest N rows for a lastN window ${TestTypes.EXTERNAL}`, async () => {
      const d = def({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        window: { kind: 'lastN', n: 2 },
      });
      expect(await ev(d, { carIdx: 0 })).to.include({ value: 94, samples: 2 });
    });

    it(`percentile, count, sum ${TestTypes.EXTERNAL}`, async () => {
      const med = def({
        source: 'car_samples',
        field: 'position',
        aggregation: 'percentile',
        p: 0.5,
      });
      expect((await ev(med, { carIdx: 1 })).value).to.equal(4);
      const n = def({ source: 'laps', field: 'lap_time', aggregation: 'count' });
      expect(await ev(n, { carIdx: 0 })).to.include({ value: 5, samples: 5 });
      const sum = def({ source: 'pit_stops', field: 'duration_s', aggregation: 'sum' });
      expect((await ev(sum, { carIdx: 0 })).value).to.equal(60);
    });

    it(`counts an open stint up to now and marks the result partial ${TestTypes.EXTERNAL}`, async () => {
      const d = def({ source: 'stints', field: 'duration', aggregation: 'max' });
      const r = await ev(d, { carIdx: 0 });
      expect(r.partial).to.equal(true);
      expect(r.value).to.equal(3600); // the closed stint, an hour, beats the open one at ~10 minutes
    });

    it(`never lets a parameter reach the SQL text ${TestTypes.EXTERNAL}`, async () => {
      const d = def({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        filter: { driverId: "A'; DROP TABLE laps; --" },
      });
      expect((await ev(d)).status).to.equal('no_data');
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM laps');
      expect(rows[0].n).to.be.greaterThan(0);
    });

    it(`maps a cancelled statement and a lost connection to typed errors ${TestTypes.EXTERNAL}`, async () => {
      const failing = (code: string) =>
        ({
          query: async () => Promise.reject(Object.assign(new Error('x'), { code })),
        }) as unknown as pg.Pool;
      const d = builtin('Best lap');
      for (const [code, want] of [
        ['57014', 'timeout'],
        ['ECONNREFUSED', 'unavailable'],
      ] as const) {
        let err: unknown;
        try {
          await evaluate(failing(code), KEY, d);
        } catch (e) {
          err = e;
        }
        expect(isMetricError(err) && err.code).to.equal(want);
      }
    });
  });

  describe('series and spread', () => {
    const ev = (d: MetricDefinition, target = {}) => evaluate(pool, KEY, d, target);
    const sev = (d: Partial<MetricDefinition>, target = {}) =>
      evaluateSeries(
        pool,
        KEY,
        def({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          shape: 'series',
          groupBy: 'lap',
          ...d,
        }),
        target,
      );

    it(`is one point per valid lap, with a gap where the in and out laps were ${TestTypes.EXTERNAL}`, async () => {
      const r = await sev({}, { carIdx: 0 });
      expect(r.points.map((p) => [p.x, p.y])).to.deep.equal([
        [1, 90],
        [2, 92],
        [3, 94],
        [6, 93],
        [7, 95],
      ]);
      expect(r.status).to.equal('ok');
    });

    it(`rolls over lap numbers, so a pit stop shortens the window and is not bridged ${TestTypes.EXTERNAL}`, async () => {
      const r = await sev({ rolling: 3 }, { carIdx: 0 });
      expect(r.points.map((p) => [p.x, p.y])).to.deep.equal([
        [1, 90],
        [2, 91],
        [3, 92],
        [6, 93], // laps 4 and 5 are invalid: only lap 6 is in the window
        [7, 94],
      ]);
    });

    it(`keeps the newest points, oldest first ${TestTypes.EXTERNAL}`, async () => {
      const r = await sev({ limit: 2 }, { carIdx: 0 });
      expect(r.points.map((p) => p.x)).to.deep.equal([6, 7]);
    });

    it(`takes the current stint of a driver with the lastStint window ${TestTypes.EXTERNAL}`, async () => {
      const r = await sev({ window: { kind: 'lastStint' } }, { driverId: 'B' });
      expect(r.points.map((p) => [p.x, p.y])).to.deep.equal([
        [6, 93],
        [7, 95],
      ]);
    });

    it(`groups laps by the car stint, carries the driver and flags the open stint ${TestTypes.EXTERNAL}`, async () => {
      const r = await sev({ groupBy: 'stint' }, { carIdx: 0 });
      expect(r.points).to.deep.equal([
        { x: 1, y: 92, driverId: 'A' },
        { x: 2, y: 94, driverId: 'B' },
      ]);
      expect(r.partial).to.equal(true);
    });

    it(`groups a driver by the car stint number, not by their own count ${TestTypes.EXTERNAL}`, async () => {
      const r = await sev({ groupBy: 'stint' }, { driverId: 'B' });
      expect(r.points).to.deep.equal([{ x: 2, y: 94, driverId: 'B' }]);
    });

    it(`groups the stints source, leaving out a stint with no value ${TestTypes.EXTERNAL}`, async () => {
      const r = await evaluateSeries(
        pool,
        KEY,
        def({
          source: 'stints',
          field: 'laps',
          aggregation: 'avg',
          shape: 'series',
          groupBy: 'stint',
        }),
        { carIdx: 0 },
      );
      expect(r.points).to.deep.equal([{ x: 1, y: 3, driverId: 'A' }]);
    });

    it(`says no data, with no points, for a car that has none ${TestTypes.EXTERNAL}`, async () => {
      expect(await sev({}, { carIdx: 99 })).to.deep.equal({
        points: [],
        partial: false,
        status: 'no_data',
      });
    });

    it(`computes the sample deviation, and no data for a single row ${TestTypes.EXTERNAL}`, async () => {
      const sd = def({ source: 'laps', field: 'lap_time', aggregation: 'stddev' });
      const r = await ev(sd, { carIdx: 0 });
      expect(r.value).to.be.closeTo(Math.sqrt(3.7), 1e-9);
      const one = await ev({ ...sd, window: { kind: 'lastN', n: 1 } }, { carIdx: 0 });
      expect(one).to.deep.equal({ value: null, samples: 0, partial: false, status: 'no_data' });
    });
  });

  describe('store', () => {
    const MAX = 25;
    const errOf = async (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: unknown) => e,
      );

    beforeEach(async () => {
      await pool.query('DELETE FROM metrics');
      await seedBuiltins(pool);
    });

    it(`seeds the four built-ins, idempotently ${TestTypes.EXTERNAL}`, async () => {
      const before = await listMetrics(pool, null);
      await seedBuiltins(pool);
      const after = await listMetrics(pool, null);
      expect(after.map((m) => m.name)).to.have.members(BUILTINS.map((b) => b.name));
      expect(after.map((m) => m.id)).to.deep.equal(before.map((m) => m.id));
      expect(after.every((m) => m.builtin && m.userId === null)).to.equal(true);
    });

    it(`ships the built-ins under fixed slugs ${TestTypes.EXTERNAL}`, async () => {
      const list = await listMetrics(pool, null);
      expect(list.map((m) => [m.name, m.slug])).to.have.deep.members([
        ['Average lap time', 'avg_lap'],
        ['Best lap', 'best_lap'],
        ['Stint average', 'stint_avg'],
        ['Average by stint', 'avg_by_stint'],
        ['Pit time', 'pit_time'],
      ]);
    });

    it(`creates, edits and deletes a user's metric ${TestTypes.EXTERNAL}`, async () => {
      const made = await createMetric(
        pool,
        1,
        {
          name: ' Rival pace ',
          description: 'last 5',
          definition: {
            source: 'laps',
            field: 'lap_time',
            aggregation: 'avg',
            window: { kind: 'lastN', n: 5 },
          },
        },
        MAX,
      );
      expect(made).to.include({
        name: 'Rival pace',
        slug: 'rival_pace',
        builtin: false,
        userId: 1,
        owned: true,
      });
      expect(made.definition.filter).to.deep.equal({ validForPace: true });
      const edited = await updateMetric(pool, 1, made.id, {
        name: 'Rival pace 10',
        slug: 'rival_pace',
        definition: { ...made.definition, window: { kind: 'lastN', n: 10 } },
      });
      expect(edited.definition.window).to.deep.equal({ kind: 'lastN', n: 10 });
      await deleteMetric(pool, 1, made.id);
      const err = await errOf(getMetric(pool, made.id, 1));
      expect(isMetricError(err) && err.code).to.equal('not_found');
    });

    it(`lists the built-ins and the caller's own metrics only ${TestTypes.EXTERNAL}`, async () => {
      await createMetric(pool, 1, { name: 'Mine', definition: builtin('Best lap') }, MAX);
      await createMetric(pool, 2, { name: 'Theirs', definition: builtin('Best lap') }, MAX);
      const names = (await listMetrics(pool, 1)).map((m) => m.name);
      expect(names).to.include('Mine').and.not.include('Theirs');
      expect(names.slice(0, BUILTINS.length)).to.have.members(BUILTINS.map((b) => b.name));
    });

    it(`hides another user's metric as missing, for reading, editing and deleting ${TestTypes.EXTERNAL}`, async () => {
      const theirs = await createMetric(
        pool,
        2,
        { name: 'Theirs', definition: builtin('Best lap') },
        MAX,
      );
      for (const act of [
        () => getMetric(pool, theirs.id, 1),
        () => updateMetric(pool, 1, theirs.id, { name: 'x', definition: theirs.definition }),
        () => deleteMetric(pool, 1, theirs.id),
        () => cloneMetric(pool, 1, theirs.id, MAX),
      ]) {
        const err = await errOf(act());
        expect(isMetricError(err) && err.code).to.equal('not_found');
      }
      expect((await getMetric(pool, theirs.id, 2)).name).to.equal('Theirs');
    });

    it(`lets two users use the same name and slug ${TestTypes.EXTERNAL}`, async () => {
      const input = { name: 'Best', slug: 'best', definition: builtin('Best lap') };
      const one = await createMetric(pool, 1, input, MAX);
      const two = await createMetric(pool, 2, input, MAX);
      expect([one.slug, two.slug]).to.deep.equal(['best', 'best']);
    });

    it(`reports a clash among one user's metrics on the field that clashed ${TestTypes.EXTERNAL}`, async () => {
      await createMetric(
        pool,
        1,
        { name: 'Best', slug: 'best', definition: builtin('Best lap') },
        MAX,
      );
      const name = await errOf(
        createMetric(
          pool,
          1,
          { name: 'Best', slug: 'other', definition: builtin('Best lap') },
          MAX,
        ),
      );
      const slug = await errOf(
        createMetric(
          pool,
          1,
          { name: 'Other', slug: 'best', definition: builtin('Best lap') },
          MAX,
        ),
      );
      expect(isMetricError(name) && [name.code, Object.keys(name.errors)]).to.deep.equal([
        'conflict',
        ['name'],
      ]);
      expect(isMetricError(slug) && [slug.code, Object.keys(slug.errors)]).to.deep.equal([
        'conflict',
        ['slug'],
      ]);
    });

    it(`refuses a metric past the user's limit ${TestTypes.EXTERNAL}`, async () => {
      for (let i = 0; i < 3; i++) {
        await createMetric(pool, 1, { name: `M${i}`, definition: builtin('Best lap') }, 3);
      }
      const err = await errOf(
        createMetric(pool, 1, { name: 'One more', definition: builtin('Best lap') }, 3),
      );
      expect(isMetricError(err) && err.code).to.equal('limit');
      expect(
        (await createMetric(pool, 2, { name: 'Other user', definition: builtin('Best lap') }, 3))
          .userId,
      ).to.equal(2);
    });

    it(`refuses a built-in's slug, an unsafe slug and a car or driver filter ${TestTypes.EXTERNAL}`, async () => {
      const builtinSlug = await errOf(
        createMetric(
          pool,
          1,
          { name: 'My best', slug: 'best_lap', definition: builtin('Best lap') },
          MAX,
        ),
      );
      const unsafe = await errOf(
        createMetric(
          pool,
          1,
          { name: 'Bad', slug: 'Not Safe', definition: builtin('Best lap') },
          MAX,
        ),
      );
      const car = await errOf(
        createMetric(
          pool,
          1,
          {
            name: 'Car three',
            definition: {
              ...builtin('Average lap time'),
              filter: { validForPace: true, carIdx: 3 },
            },
          },
          MAX,
        ),
      );
      expect(isMetricError(builtinSlug) && builtinSlug.errors).to.have.property('slug');
      expect(isMetricError(unsafe) && unsafe.errors).to.have.property('slug');
      expect(isMetricError(car) && car.errors).to.have.property('definition.filter.carIdx');
    });

    it(`rejects an invalid definition with field-level errors, and stores nothing ${TestTypes.EXTERNAL}`, async () => {
      const err = await errOf(
        createMetric(
          pool,
          1,
          { name: '', definition: { source: 'laps', field: 'nope', aggregation: 'sum' } },
          MAX,
        ),
      );
      expect(isMetricError(err) && err.code).to.equal('invalid');
      expect((err as MetricError).errors).to.include.keys('name', 'definition.field');
      expect(await listMetrics(pool, 1)).to.have.length(BUILTINS.length);
    });

    it(`stores a series definition and gives it back ${TestTypes.EXTERNAL}`, async () => {
      const d = def({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        shape: 'series',
        groupBy: 'lap',
        rolling: 5,
        limit: 30,
      });
      const m = await createMetric(pool, 1, { name: 'Pace five', definition: d }, MAX);
      expect((await getMetric(pool, m.id, 1)).definition).to.deep.equal(d);
    });

    it(`keeps built-ins read-only but copyable to the caller ${TestTypes.EXTERNAL}`, async () => {
      const [first] = await listMetrics(pool, 1);
      for (const act of [
        () => updateMetric(pool, 1, first.id, { name: 'x', definition: first.definition }),
        () => deleteMetric(pool, 1, first.id),
      ]) {
        const err = await errOf(act());
        expect(isMetricError(err) && err.code).to.equal('builtin');
      }
      const one = await cloneMetric(pool, 1, first.id, MAX);
      const two = await cloneMetric(pool, 1, first.id, MAX);
      expect([one.name, two.name]).to.deep.equal([
        `${first.name} (copy)`,
        `${first.name} (copy 2)`,
      ]);
      expect([one.slug, two.slug]).to.deep.equal([`${first.slug}_copy`, `${first.slug}_copy2`]);
      expect(one).to.include({ builtin: false, userId: 1 });
      expect(one.definition).to.deep.equal(first.definition);
    });

    it(`a re-seed restores an edited built-in definition ${TestTypes.EXTERNAL}`, async () => {
      await pool.query(`UPDATE metrics SET definition = '{}'::jsonb WHERE name = 'Best lap'`);
      await seedBuiltins(pool);
      const best = (await listMetrics(pool, null)).find((m) => m.name === 'Best lap')!;
      expect(best.definition).to.deep.equal(builtin('Best lap'));
    });

    it(`a re-seed leaves a user's metric named like a built-in alone ${TestTypes.EXTERNAL}`, async () => {
      const mine = await createMetric(
        pool,
        1,
        { name: 'Best lap', slug: 'my_best', definition: builtin('Pit time') },
        MAX,
      );
      await seedBuiltins(pool);
      expect((await getMetric(pool, mine.id, 1)).definition).to.deep.equal(builtin('Pit time'));
    });

    it(`deletes a user's metrics with the user ${TestTypes.EXTERNAL}`, async () => {
      await pool.query(
        `INSERT INTO users (id, sub, "displayName", public_id) VALUES (3, 'u3', 'Three', 'p3')`,
      );
      await createMetric(pool, 3, { name: 'Gone', definition: builtin('Best lap') }, MAX);
      await pool.query('DELETE FROM users WHERE id = 3');
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM metrics WHERE user_id = 3');
      expect(rows[0].n).to.equal(0);
    });

    it(`definitions survive a new pool (a restart) ${TestTypes.EXTERNAL}`, async () => {
      await createMetric(pool, 1, { name: 'Persisted', definition: builtin('Pit time') }, MAX);
      const fresh = new pg.Pool({ connectionString: DATABASE_URL });
      try {
        expect((await listMetrics(fresh, 1)).map((m) => m.name)).to.include('Persisted');
      } finally {
        await fresh.end();
      }
    });
  });

  // Docs/Specs/data-retention.md §3: a rolled-up session's sample metrics come from its stats rows, exactly.
  describe('a rolled-up session', () => {
    const ROLLED = 'metrics-rollup:0';
    const car = (over: Partial<MetricDefinition>): MetricDefinition =>
      def({ source: 'car_samples', field: 'position', aggregation: 'avg', ...over });
    const tel = (over: Partial<MetricDefinition>): MetricDefinition =>
      def({ source: 'telemetry_samples', field: 'speed', aggregation: 'avg', ...over });
    const cases: Array<[string, MetricDefinition, object]> = [
      ['avg position of a car', car({}), { carIdx: 1 }],
      ['min position of a car', car({ aggregation: 'min' }), { carIdx: 1 }],
      ['max gap of a car', car({ field: 'gap_to_leader', aggregation: 'max' }), { carIdx: 1 }],
      [
        'count of gaps of a driver',
        car({ field: 'gap_to_leader', aggregation: 'count' }),
        { driverId: 'S' },
      ],
      ['avg speed of a driver', tel({}), { driverId: 'A' }],
      ['min speed', tel({ aggregation: 'min' }), {}],
      ['max fuel level', tel({ field: 'fuel_level', aggregation: 'max' }), {}],
      ['count of speeds', tel({ aggregation: 'count' }), {}],
    ];
    let raw: Array<Awaited<ReturnType<typeof evaluate>>>;
    let percentileBefore: Awaited<ReturnType<typeof evaluate>>;
    // Series by lap over samples (Docs/Specs/metric-builder.md §3).
    const seriesCases: Array<[string, MetricDefinition, object]> = [
      ['avg position by lap', car({ shape: 'series', groupBy: 'lap' }), { carIdx: 1 }],
      [
        'max gap by lap',
        car({ field: 'gap_to_leader', aggregation: 'max', shape: 'series', groupBy: 'lap' }),
        { carIdx: 1 },
      ],
      [
        'rolling avg speed by lap',
        tel({ shape: 'series', groupBy: 'lap', rolling: 2 }),
        { driverId: 'A' },
      ],
      [
        'count of speeds by lap',
        tel({ aggregation: 'count', shape: 'series', groupBy: 'lap' }),
        {},
      ],
    ];
    let rawSeries: Array<Awaited<ReturnType<typeof evaluateSeries>>>;
    const percentile = car({ aggregation: 'percentile', p: 0.5 });

    before(async () => {
      await pool.query(
        'INSERT INTO sessions (session_key, started_at, ended_at) VALUES ($1, now(), now())',
        [ROLLED],
      );
      const t0 = Date.now() - 3_600_000;
      for (let i = 0; i < 40; i++) {
        const lap = 1 + Math.floor(i / 10);
        const dist = (i % 10) / 10 + 0.03;
        await pool.query(
          `INSERT INTO car_samples (session_key, car_idx, ts, lap, lap_dist_pct, position, class_position, gap_to_leader, driver_id)
           VALUES ($1, 1, $2, $3, $4, $5, $5, $6, $7)`,
          [
            ROLLED,
            new Date(t0 + i * 5000),
            lap,
            i === 7 ? null : dist,
            2 + (i % 3),
            i === 12 ? null : i * 0.25,
            i < 20 ? 'R' : 'S',
          ],
        );
        await pool.query(
          `INSERT INTO telemetry_samples (session_key, car_idx, ts, lap, lap_dist_pct, speed, fuel_level, driver_id)
           VALUES ($1, 0, $2, $3, $4, $5, $6, $7)`,
          [
            ROLLED,
            new Date(t0 + i * 1000),
            lap,
            dist,
            i === 3 ? null : 150 + ((i * 7) % 60),
            40 - i * 0.1,
            i < 25 ? 'A' : 'B',
          ],
        );
      }
      raw = await Promise.all(cases.map(([, d, target]) => evaluate(pool, ROLLED, d, target)));
      percentileBefore = await evaluate(pool, ROLLED, percentile, { carIdx: 1 });
      rawSeries = await Promise.all(
        seriesCases.map(([, d, target]) => evaluateSeries(pool, ROLLED, d, target)),
      );

      const rollupPool = new pg.Pool({ connectionString: DATABASE_URL });
      const rollup = new SampleRollup(
        'unused',
        silentLogger,
        { liveKeys: () => [] },
        {},
        () => rollupPool,
      );
      await rollup.rollUp(ROLLED);
      await rollup.stop();
      // The raw rows could now go: what follows reads only the rollups.
      await pool.query('DELETE FROM car_samples WHERE session_key = $1', [ROLLED]);
      await pool.query('DELETE FROM telemetry_samples WHERE session_key = $1', [ROLLED]);
    });

    cases.forEach(([name, d, target], i) => {
      it(`gives the same ${name} as from the raw samples ${TestTypes.EXTERNAL}`, async () => {
        const after = await evaluate(pool, ROLLED, d, target);

        expect(after.status).to.equal('ok');
        expect(after.samples).to.equal(raw[i].samples);
        expect(after.value).to.be.closeTo(raw[i].value!, 1e-9);
      });
    });

    it(`gives a percentile over tenths of a lap close to the raw one ${TestTypes.EXTERNAL}`, async () => {
      const after = await evaluate(pool, ROLLED, percentile, { carIdx: 1 });

      expect(after.value).to.be.closeTo(percentileBefore.value!, 1);
    });

    seriesCases.forEach(([name, d, target], i) => {
      it(`gives the same ${name} as from the raw samples ${TestTypes.EXTERNAL}`, async () => {
        const after = await evaluateSeries(pool, ROLLED, d, target);

        expect(after.status).to.equal('ok');
        expect(after.points.map((p) => p.x)).to.deep.equal(rawSeries[i].points.map((p) => p.x));
        after.points.forEach((p, j) => expect(p.y).to.be.closeTo(rawSeries[i].points[j].y, 1e-9));
      });
    });
  });

  // Docs/Specs/metric-builder.md §3: what a saved explorer query adds to a metric, against hand-written SQL.
  describe('metric builder extensions', () => {
    const one = async (sql: string, values: unknown[] = [KEY]) =>
      (await pool.query(sql, values)).rows;

    it(`takes the first and last lap by completion time ${TestTypes.EXTERNAL}`, async () => {
      const first = await evaluate(
        pool,
        KEY,
        def({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'first',
          filter: { validForPace: null },
        }),
        { carIdx: 0 },
      );
      const last = await evaluate(
        pool,
        KEY,
        def({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'last',
          filter: { validForPace: null },
        }),
        { carIdx: 0 },
      );
      const [r] = await one(
        `SELECT (array_agg(lap_time ORDER BY completed_at))[1]::float8 AS f, (array_agg(lap_time ORDER BY completed_at DESC))[1]::float8 AS l
           FROM laps WHERE session_key = $1 AND car_idx = 0`,
      );
      expect([first.value, last.value]).to.deep.equal([r.f, r.l]);
    });

    it(`takes the last pit stop's duration ${TestTypes.EXTERNAL}`, async () => {
      const last = await evaluate(
        pool,
        KEY,
        def({ source: 'pit_stops', field: 'duration_s', aggregation: 'last' }),
        { carIdx: 0 },
      );
      expect(last.value).to.equal(35);
    });

    it(`runs a fuel total lap by lap, the last point the session's total ${TestTypes.EXTERNAL}`, async () => {
      const r = await evaluateSeries(
        pool,
        KEY,
        def({
          source: 'laps',
          field: 'fuel_used',
          aggregation: 'sum',
          shape: 'series',
          groupBy: 'lap',
          cumulative: true,
        }),
        { carIdx: 0 },
      );
      const rows = await one(
        `SELECT lap AS x, sum(sum(fuel_used)) OVER (ORDER BY lap)::float8 AS y FROM laps
          WHERE session_key = $1 AND car_idx = 0 AND fuel_used IS NOT NULL GROUP BY lap ORDER BY lap`,
      );
      expect(r.points.map((p) => [p.x, p.y])).to.deep.equal(rows.map((x) => [x.x, x.y]));
    });

    it(`keeps the true total when the newest points are cut ${TestTypes.EXTERNAL}`, async () => {
      const r = await evaluateSeries(
        pool,
        KEY,
        def({
          source: 'laps',
          field: 'fuel_used',
          aggregation: 'sum',
          shape: 'series',
          groupBy: 'lap',
          cumulative: true,
          limit: 2,
        }),
        { carIdx: 0 },
      );
      expect(r.points.map((p) => [p.x, p.y])).to.deep.equal([
        [6, 12],
        [7, 14],
      ]);
    });

    it(`draws pit stops by lap ${TestTypes.EXTERNAL}`, async () => {
      const r = await evaluateSeries(
        pool,
        KEY,
        def({
          source: 'pit_stops',
          field: 'duration_s',
          aggregation: 'max',
          shape: 'series',
          groupBy: 'lap',
        }),
        {},
      );
      expect(r.points.map((p) => [p.x, p.y])).to.deep.equal([
        [3, 40],
        [6, 35],
      ]);
    });

    it(`evaluates a whole-session value with no target ${TestTypes.EXTERNAL}`, async () => {
      const best = await evaluate(pool, KEY, builtin('Best lap'), {});
      const [r] = await one(
        'SELECT min(lap_time)::float8 AS v FROM laps WHERE session_key = $1 AND valid_for_pace',
      );
      expect(best.value).to.equal(r.v);
    });
  });

  describe('HTTP API', () => {
    let server: Server;
    let service: MetricsService;
    let base: string;
    const request = (url: string, init: RequestInit = {}) =>
      fetch(`${base}${url}`, {
        ...init,
        headers: { 'content-type': 'application/json', ...init.headers },
      });

    before(async () => {
      await pool.query('DELETE FROM metrics');
      await seedBuiltins(pool);
      const logger = {
        info() {},
        warn() {},
        error() {},
        debug() {},
      } as unknown as NamespacedLogger;
      service = new MetricsService(DATABASE_URL!, logger, { maxPerUser: 25 });
      const app = express();
      app.metrics = service;
      app.logger = logger;
      // The caller's live session is the seeded one (Docs/Specs/concurrent-sessions.md §3).
      app.sessionMembership = { liveViewOf: async () => ({ sessionKey: KEY, carIdx: 0 }) } as never;
      // No binding rows: `target=mine` falls back to the live membership's car.
      app.dao = { userSessions: { carsFor: async () => null } } as never;
      app.use(express.json());
      // An admin, so every session and car is open to the caller (Docs/Specs/session-bindings.md).
      app.config = { getSection: () => ({ adminGroup: 'admins' }) } as never;
      app.use(
        '/api/metrics',
        createMetricsRouter({
          requireUser: (req, _res, next) => {
            req.user = { id: 1, groups: ['admins'] } as never;
            next();
          },
        }),
      );
      app.use(error_middleware);
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(async () => {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      await service?.stop();
    });

    it(`lists metrics and evaluates one for a car, defaulting to the live session ${TestTypes.EXTERNAL}`, async () => {
      const list = (await (await request('/api/metrics')).json()) as {
        metrics: { id: number; name: string }[];
      };
      const best = list.metrics.find((m) => m.name === 'Best lap')!;
      const res = await request(`/api/metrics/${best.id}/evaluate?car=0`);
      expect(res.status).to.equal(200);
      expect(await res.json()).to.include({ sessionKey: KEY, value: 90, samples: 5, status: 'ok' });
    });

    it(`evaluates a series metric to points ${TestTypes.EXTERNAL}`, async () => {
      const made = await createMetric(
        pool,
        1,
        {
          name: 'Pace by lap',
          definition: def({
            source: 'laps',
            field: 'lap_time',
            aggregation: 'avg',
            shape: 'series',
            groupBy: 'lap',
          }),
        },
        25,
      );
      const res = await request(`/api/metrics/${made.id}/evaluate?car=0`);
      expect(res.status).to.equal(200);
      const body = (await res.json()) as { points: { x: number; y: number }[]; status: string };
      expect(body.status).to.equal('ok');
      expect(body.points.map((p) => p.x)).to.deep.equal([1, 2, 3, 6, 7]);
    });

    it(`evaluates for the caller's own car with target=mine ${TestTypes.EXTERNAL}`, async () => {
      const list = (await (await request('/api/metrics')).json()) as {
        metrics: { id: number; name: string }[];
      };
      const best = list.metrics.find((m) => m.name === 'Best lap')!;
      const body = await (await request(`/api/metrics/${best.id}/evaluate?target=mine`)).json();
      expect(body).to.include({ sessionKey: KEY, value: 90, status: 'ok' });
      expect(body.target).to.deep.equal({ carIdx: 0 });
    });

    it(`creates a metric for the caller, and never shows them another user's ${TestTypes.EXTERNAL}`, async () => {
      const created = await request('/api/metrics', {
        method: 'POST',
        body: JSON.stringify({ name: 'HTTP best', definition: builtin('Best lap') }),
      });
      expect(created.status).to.equal(201);
      expect(await created.json()).to.include({ slug: 'http_best', owned: true, userId: 1 });
      const theirs = await createMetric(
        pool,
        2,
        { name: 'Not yours', definition: builtin('Best lap') },
        25,
      );
      const list = (await (await request('/api/metrics')).json()) as {
        metrics: { name: string }[];
      };
      expect(list.metrics.map((m) => m.name))
        .to.include('HTTP best')
        .and.not.include('Not yours');
      expect((await request(`/api/metrics/${theirs.id}/evaluate?car=0`)).status).to.equal(404);
      expect((await request(`/api/metrics/${theirs.id}`, { method: 'DELETE' })).status).to.equal(
        404,
      );
    });

    it(`answers no data with a null value, not 0 ${TestTypes.EXTERNAL}`, async () => {
      const list = (await (await request('/api/metrics')).json()) as {
        metrics: { id: number; name: string }[];
      };
      const best = list.metrics.find((m) => m.name === 'Best lap')!;
      const body = (await (await request(`/api/metrics/${best.id}/evaluate?car=99`)).json()) as {
        value: number | null;
        status: string;
      };
      expect(body).to.include({ value: null, status: 'no_data' });
    });

    it(`rejects bad input with a code, and unknown metrics with 404 ${TestTypes.EXTERNAL}`, async () => {
      expect((await request('/api/metrics/1/evaluate?car=abc')).status).to.equal(400);
      expect((await request('/api/metrics/999999/evaluate?car=0')).status).to.equal(404);
      const bad = await request('/api/metrics', {
        method: 'POST',
        body: JSON.stringify({ name: 'x', definition: { source: 'laps' } }),
      });
      expect(bad.status).to.equal(400);
      const body = (await bad.json()) as {
        details: { code: string; errors: Record<string, string> };
      };
      expect(body.details.code).to.equal('invalid');
      expect(body.details.errors).to.have.property('definition.field');
    });

    it(`lists sessions and the cars and drivers to evaluate for ${TestTypes.EXTERNAL}`, async () => {
      await pool.query(
        `INSERT INTO sessions (session_key, started_at, track_name) VALUES ($1, now(), 'Okayama') ON CONFLICT DO NOTHING`,
        [KEY],
      );
      const sessions = (await (await request('/api/metrics/sessions')).json()) as {
        live: string;
        sessions: { sessionKey: string }[];
      };
      expect(sessions.live).to.equal(KEY);
      expect(sessions.sessions.map((s) => s.sessionKey)).to.include(KEY);
      const t = (await (
        await request(`/api/metrics/sessions/${encodeURIComponent(KEY)}/targets`)
      ).json()) as {
        cars: { carIdx: number; carClassName: string | null }[];
        drivers: { driverId: string; driverName: string }[];
      };
      expect(t.cars.map((c) => [c.carIdx, c.carClassName])).to.deep.equal([
        [0, 'GT3'],
        [1, 'GT3'],
        [2, 'GTP'],
      ]);
      expect(t.drivers.map((d) => [d.driverId, d.driverName])).to.deep.equal([
        ['A', 'Alice'],
        ['B', 'Bob'],
      ]);
    });
  });

  it('should read an analysed car and a field-only car by the same lap rule for a chart', async () => {
    const key = 'common-pace:0';
    // Each car: three 90 s laps, one slow caution lap. Only the analysed car (0) marked its own as not for pace.
    for (const [carIdx, slowIsPace] of [
      [0, false],
      [1, true],
    ] as const) {
      for (const [lap, time, valid] of [
        [1, 90, true],
        [2, 90, true],
        [3, 90, true],
        [4, 130, slowIsPace],
      ] as const) {
        await pool.query(
          `INSERT INTO laps (session_key, car_idx, lap, lap_time, valid_for_fuel, valid_for_pace, exclusions, completed_at)
           VALUES ($1, $2, $3, $4, false, $5, '{}', now())`,
          [key, carIdx, lap, time, valid],
        );
      }
    }
    const avg = builtin('Average lap time');

    const plain = await evaluate(pool, key, avg, { carIdx: 1 });
    const mine = await evaluate(pool, key, avg, { carIdx: 0 }, 'all', { commonPace: true });
    const rival = await evaluate(pool, key, avg, { carIdx: 1 }, 'all', { commonPace: true });

    expect(plain.value).to.equal(100);
    expect([mine.value, rival.value]).to.deep.equal([90, 90]);
  });
});
