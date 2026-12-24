/**
 * The Data Explorer against real PostgreSQL (Docs/Specs/data-explorer-view.md): the page's examples checked against
 * hand-written SQL, two sessions compared, car data limited to the caller's car per session, a sample source over a
 * rolled-up and a raw session, and the HTTP route.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset, so `npm test` stays hermetic.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/explore.test.ts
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
import type { ExploreQuery, ExploreResult } from '@iracing-engineer/types';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import { createPgWriter } from '../../src/utils/pg-writer.utils.js';
import { PersistenceQueue } from '../../src/entities/persistence-queue.js';
import { SampleRollup } from '../../src/entities/retention/sample-rollup.js';
import { ExploreService, type ExploreAccess } from '../../src/entities/explore/explore-service.js';
import { createExploreRouter } from '../../src/handlers/explore.js';
import { error_middleware } from '../../src/middleware/error_handler.js';
import { AuthConfigSchema, ExploreConfigSchema } from '../../src/types/config.js';
import { validateExploreQuery } from '../../src/utils/explore-validate.utils.js';
import { computeIntervals, type RawSample } from '../../src/utils/explorer-series.utils.js';
import { resolvePicks } from '../../src/entities/explore/picks.js';
import { ExploreSignals } from '../../src/entities/explore/signals.js';
import type { PersistRecord } from '../../src/types/persist-records.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const S1 = 'explore-1:0';
const S2 = 'explore-2:0';
const CONFIG = ExploreConfigSchema.parse(undefined);
const { timeoutMs: _timeout, perUser: _perUser, live: _live, ...LIMITS } = CONFIG;
const QUERY_LIMITS = { ...LIMITS, sampleRefetchMs: CONFIG.live.sampleRefetchMs };
const silentLogger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
} as unknown as NamespacedLogger;

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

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

/** A query as the page sends it, validated (and defaulted) as the route does. */
const q = (input: Record<string, unknown>): ExploreQuery => {
  const r = validateExploreQuery({ sessions: [S1], ...input }, QUERY_LIMITS);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.query;
};
const ALL1: ExploreAccess = new Map([[S1, 'all']]);
const BOTH: ExploreAccess = new Map([
  [S1, 'all'],
  [S2, 'all'],
]);

describe('explore (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let service: ExploreService;
  /** The car samples of S2 as raw rows, before the rollup removed them. */
  let samplesBefore: { max: number; avg: number; n: number };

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
    await seed();
    service = new ExploreService(DATABASE_URL, silentLogger, CONFIG);
  });

  after(async () => {
    await service?.stop();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  /** Specific car picks resolve to themselves in every session, as the route resolves them. */
  const picksOf = (query: ExploreQuery, access: ExploreAccess) =>
    query.filter.cars
      ? new Map(
          [...access.keys()].map(
            (k) => [k, resolvePicks(query.filter.cars!, k, null, [])] as const,
          ),
        )
      : undefined;
  const run = (query: ExploreQuery, access: ExploreAccess = ALL1) =>
    service.run(1, query, access, picksOf(query, access));
  const rowsOf = (r: ExploreResult) => (r.shape === 'rows' ? r.rows : []);
  const seriesOf = (r: ExploreResult) => (r.shape === 'series' ? r.series : []);

  /**
   * S1 as the metrics test lays it out: car 0 is the team car (driver A in stint 1, laps 1 to 3, in lap 4; driver B in
   * the open stint 2, out lap 5), cars 1 and 2 are rivals in classes 1 and 2. S2, an earlier session at another track,
   * has cars 0 and 1 again, and its car samples are rolled up.
   */
  async function seed(): Promise<void> {
    await pool.query(
      `INSERT INTO sessions (session_key, track_name, started_at, ended_at)
       VALUES ($1, 'Spa', now() - interval '3 hours', now()), ($2, 'Monza', now() - interval '3 days', now() - interval '3 days')`,
      [S1, S2],
    );
    const cars = new PersistenceQueue(createPgWriter(pool));
    for (const key of [S1, S2]) {
      for (const [carIdx, classId, className, number] of [
        [0, 1, 'GT3', '7'],
        [1, 1, 'GT3', '8'],
        [2, 2, 'GTP', '9'],
      ] as const) {
        cars.enqueue({
          kind: 'session_car',
          sessionKey: key,
          carIdx,
          carClassId: classId,
          carClassName: className,
          carNumber: number,
          teamName: `Team ${number}`,
        });
      }
    }
    await cars.flush();

    const lap = (
      key: string,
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
        [key, carIdx, driver, n, time, fuel, fuel !== null, pace, 1000 - n * 10],
      );
    await lap(S1, 0, 1, 'A', 90, true, 2);
    await lap(S1, 0, 2, 'A', 92, true, 2);
    await lap(S1, 0, 3, 'A', 94, true, 2);
    await lap(S1, 0, 4, 'A', 100, false, 2); // in lap
    await lap(S1, 0, 5, 'B', 96, false, 2); // out lap
    await lap(S1, 0, 6, 'B', 93, true, 2);
    await lap(S1, 0, 7, 'B', 95, true, 2);
    await lap(S1, 1, 1, 'R', 100, true, 3);
    await lap(S1, 1, 2, 'R', 101, true, 3);
    await lap(S1, 2, 1, 'S', 80, true, null);
    await lap(S1, 2, 2, 'S', 81, true, null);
    await lap(S2, 0, 1, 'A', 91, true, 2.5);
    await lap(S2, 0, 2, 'A', 93, true, 2.5);
    await lap(S2, 0, 3, 'A', 95, true, 2.5);
    await lap(S2, 1, 1, 'R', 99, true, 3);
    await lap(S2, 1, 2, 'R', 102, true, 3);

    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, start_lap, end_lap, laps)
       VALUES ($1, 0, 1, 'A', now() - interval '2 hours', now() - interval '1 hour', 0, 3, 3),
              ($1, 0, 2, 'B', now() - interval '10 minutes', NULL, 4, NULL, NULL)`,
      [S1],
    );
    for (const key of [S1, S2]) {
      await pool.query(
        `INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at)
         VALUES ($1, 0, 'A', 'Alice', now() - interval '2 hours'), ($1, 0, 'B', 'Bob', now() - interval '10 minutes'),
                ($1, 1, 'R', 'Rita', now() - interval '2 hours'), ($1, 2, 'S', 'Sam', now() - interval '2 hours')`,
        [key],
      );
    }

    const t0 = Date.now() - 3_600_000;
    for (const [key, n] of [
      [S1, 6],
      [S2, 30],
    ] as const) {
      for (let i = 0; i < n; i++) {
        await pool.query(
          `INSERT INTO car_samples (session_key, car_idx, ts, lap, lap_dist_pct, position, driver_id)
           VALUES ($1, 1, $2, $3, $4, $5, 'R')`,
          [key, new Date(t0 + i * 5000), 1 + Math.floor(i / 10), (i % 10) / 10 + 0.03, 2 + (i % 4)],
        );
      }
    }
    const { rows } = await pool.query(
      `SELECT max(position) AS max, avg(position)::float8 AS avg, count(position)::int AS n
         FROM car_samples WHERE session_key = ANY($1::text[])`,
      [[S1, S2]],
    );
    samplesBefore = rows[0];
    const rollupPool = new pg.Pool({ connectionString: DATABASE_URL });
    const rollup = new SampleRollup(
      'unused',
      silentLogger,
      { liveKeys: () => [] },
      {},
      () => rollupPool,
    );
    await rollup.rollUp(S2);
    await rollup.stop();
    await pool.query('DELETE FROM car_samples WHERE session_key = $1', [S2]);
  }

  describe('the examples', () => {
    it(`total fuel for my car is the sum of its laps' fuel ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({ source: 'laps', field: 'fuel_used', aggregation: 'sum' }),
        new Map([[S1, [0]]]),
      );
      const { rows } = await pool.query(
        'SELECT sum(fuel_used)::float8 AS v FROM laps WHERE session_key = $1 AND car_idx = 0',
        [S1],
      );

      expect(result).to.deep.include({
        shape: 'value',
        value: rows[0].v,
        samples: 7,
        carDataLimited: true,
      });
    });

    it(`cumulative fuel by lap runs the total up lap by lap ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'fuel_used',
          aggregation: 'sum',
          filter: { cars: [0] },
          axis: 'lap',
          cumulative: true,
        }),
      );

      expect(seriesOf(result)).to.have.length(1);
      expect(seriesOf(result)[0].points).to.deep.equal(
        [1, 2, 3, 4, 5, 6, 7].map((x) => ({ x, y: 2 * x })),
      );
    });

    it(`average pace counts only laps valid for pace ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(q({ source: 'laps', field: 'lap_time', aggregation: 'avg' }));
      const { rows } = await pool.query(
        'SELECT avg(lap_time)::float8 AS v, count(*)::int AS n FROM laps WHERE session_key = $1 AND valid_for_pace',
        [S1],
      );

      expect(result).to.deep.include({ shape: 'value', value: rows[0].v, samples: rows[0].n });
    });

    it(`rolling pace averages the last three laps that exist ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          filter: { cars: [0] },
          axis: 'lap',
          rolling: 3,
        }),
      );

      expect(seriesOf(result)[0].points).to.deep.equal([
        { x: 1, y: 90 },
        { x: 2, y: 91 },
        { x: 3, y: 92 },
        { x: 6, y: 93 },
        { x: 7, y: 94 },
      ]);
    });

    it(`average pace by driver matches a GROUP BY, slowest first ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({ source: 'laps', field: 'lap_time', aggregation: 'avg', groupBy: ['driver'] }),
      );
      const { rows } = await pool.query(
        `SELECT driver_id, avg(lap_time)::float8 AS v FROM laps WHERE session_key = $1 AND valid_for_pace
          GROUP BY driver_id ORDER BY v DESC`,
        [S1],
      );

      expect(rowsOf(result).map((r) => [r.groups[0].id, r.value])).to.deep.equal(
        rows.map((r) => [r.driver_id, r.v]),
      );
      expect(rowsOf(result).map((r) => r.groups[0].label)).to.deep.equal([
        'Rita',
        'Bob',
        'Alice',
        'Sam',
      ]);
    });

    it(`best lap by team ranks the fastest first ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'min',
          groupBy: ['car'],
          topK: { k: 10, order: 'asc' },
        }),
      );

      expect(rowsOf(result).map((r) => [r.groups[0].label, r.value])).to.deep.equal([
        ['#9 Team 9', 80],
        ['#7 Team 7', 90],
        ['#8 Team 8', 100],
      ]);
      expect(result.cut).to.deep.equal({});
    });
  });

  describe('more of the engine', () => {
    it(`compares two sessions by driver and session ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          sessions: [S1, S2],
          groupBy: ['driver'],
        }),
        BOTH,
      );
      const byKey = Object.fromEntries(
        rowsOf(result).map((r) => [`${r.groups[0].id}|${r.groups[1].id}`, r.value]),
      );

      expect(rowsOf(result)).to.have.length(6);
      expect(byKey[`A|${S2}`]).to.equal(93);
      expect(byKey[`A|${S1}`]).to.equal(92);
      const s2 = rowsOf(result).find((r) => r.groups[1].id === S2)!;
      expect(s2.groups[1].label).to.match(/^Monza · /);
    });

    it(`draws a line per session on the lap axis ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          sessions: [S1, S2],
          axis: 'lap',
        }),
        BOTH,
      );

      expect(
        seriesOf(result)
          .map((s) => s.groups[0].id)
          .sort(),
      ).to.deep.equal([S1, S2].sort());
    });

    it(`gives a rival's fuel as no data to a member who drives car 0 ${TestTypes.EXTERNAL}`, async () => {
      const member: ExploreAccess = new Map([[S1, [0]]]);
      const byCar = await run(
        q({ source: 'laps', field: 'fuel_used', aggregation: 'sum', groupBy: ['car'] }),
        member,
      );
      const rival = await run(
        q({ source: 'laps', field: 'fuel_used', aggregation: 'sum', filter: { cars: [1] } }),
        member,
      );

      expect(rowsOf(byCar).map((r) => r.groups[0].id)).to.deep.equal(['0']);
      expect(rival).to.deep.include({ value: null, samples: 0, carDataLimited: true });
    });

    it(`restricts car data per session: all cars in one, the member's in the other ${TestTypes.EXTERNAL}`, async () => {
      const mixed: ExploreAccess = new Map<string, 'all' | number[]>([
        [S1, 'all'],
        [S2, [0]],
      ]);
      const result = await run(
        q({
          source: 'laps',
          field: 'fuel_used',
          aggregation: 'sum',
          sessions: [S1, S2],
          groupBy: ['car'],
        }),
        mixed,
      );

      expect(
        rowsOf(result)
          .map((r) => `${r.groups[0].id}|${r.groups[1].id}`)
          .sort(),
      ).to.deep.equal([`0|${S1}`, `1|${S1}`, `0|${S2}`].sort());
    });

    it(`averages laps by stint, the in lap in the stint it closes ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          filter: { cars: [0], validForPace: null },
          axis: 'stint',
        }),
      );

      const [line] = seriesOf(result);
      expect(line.points.map((p) => p.x)).to.deep.equal([1, 2]);
      expect(line.points[0].y).to.equal(94);
      expect(line.points[1].y).to.be.closeTo(94.6667, 1e-3);
    });

    it(`starts each driver at their own first stint ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          groupBy: ['driver'],
          axis: 'driverStint',
        }),
      );

      // B drives the car's second stint, which is B's first.
      expect(
        Object.fromEntries(seriesOf(result).map((l) => [l.groups[0].id, l.points.map((p) => p.x)])),
      ).to.deep.equal({ A: [1], B: [1] });
    });

    it(`draws each stint from lap 1, the in lap at the end of the stint it closes ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          filter: { cars: [0], validForPace: null },
          groupBy: ['stint'],
          axis: 'lapInStint',
        }),
      );

      expect(seriesOf(result).map((l) => [l.groups[0].label, l.points])).to.have.deep.members([
        [
          'Stint 1',
          [
            { x: 1, y: 90 },
            { x: 2, y: 92 },
            { x: 3, y: 94 },
            { x: 4, y: 100, flags: ['invalid'] },
          ],
        ],
        [
          'Stint 2',
          [
            { x: 1, y: 96, flags: ['invalid'] },
            { x: 2, y: 93 },
            { x: 3, y: 95 },
          ],
        ],
      ]);
    });

    it(`picks the leader in each session, from the raw samples or the stored points ${TestTypes.EXTERNAL}`, async () => {
      const picks = new Map(
        await Promise.all(
          [S1, S2].map(
            async (k) =>
              [k, resolvePicks(['leader'], k, null, await service.finishedStandings(k))] as const,
          ),
        ),
      );
      const query = q({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        sessions: [S1, S2],
        filter: { cars: ['leader'] },
        groupBy: ['car'],
      });

      const result = await service.run(1, query, BOTH, picks);

      expect(
        rowsOf(result).map((r) => [r.groups[0].id, r.groups[1].id, r.value]),
      ).to.have.deep.members([
        ['1', S1, 100.5],
        ['1', S2, 100.5],
      ]);
      expect(result.unresolved).to.deep.equal([]);
    });

    it(`draws each driver's average as their reference ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          groupBy: ['driver'],
          axis: 'lap',
          reference: { aggregation: 'avg' },
        }),
      );

      expect(
        Object.fromEntries(seriesOf(result).map((l) => [l.groups[0].id, l.reference])),
      ).to.deep.equal({
        A: 92,
        B: 94,
        R: 100.5,
        S: 80.5,
      });
    });

    it(`flags the laps that were not valid for pace on a car's line ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          groupBy: ['car'],
          filter: { cars: [0], validForPace: null },
          axis: 'lap',
        }),
      );

      expect(
        seriesOf(result)[0]
          .points.filter((p) => p.flags)
          .map((p) => [p.x, p.flags]),
      ).to.deep.equal([
        [4, ['invalid']],
        [5, ['invalid']],
      ]);
    });

    it(`marks the new driver at the last lap the car had completed ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          groupBy: ['car'],
          filter: { cars: [0] },
          axis: 'lap',
          markers: ['drivers', 'stints'],
        }),
      );

      expect(result.shape === 'series' && result.markers).to.deep.equal([
        { kind: 'stints', sessionKey: S1, carIdx: 0, x: 0, label: 'Stint 1' },
        { kind: 'stints', sessionKey: S1, carIdx: 0, x: 4, label: 'Stint 2' },
        { kind: 'drivers', sessionKey: S1, carIdx: 0, x: 7, label: 'Driver: Bob' },
      ]);
    });

    it(`takes the first and last lap by completion time ${TestTypes.EXTERNAL}`, async () => {
      const first = await run(
        q({ source: 'laps', field: 'lap_time', aggregation: 'first', filter: { cars: [0] } }),
      );
      const last = await run(
        q({ source: 'laps', field: 'lap_time', aggregation: 'last', filter: { cars: [0] } }),
      );

      expect([
        first.shape === 'value' && first.value,
        last.shape === 'value' && last.value,
      ]).to.deep.equal([90, 95]);
    });

    it(`groups by class with its name ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({ source: 'laps', field: 'lap_time', aggregation: 'min', groupBy: ['class'] }),
      );

      expect(rowsOf(result).map((r) => [r.groups[0].label, r.value])).to.deep.equal([
        ['GT3', 90],
        ['GTP', 80],
      ]);
    });

    it(`reads a sample source over a rolled-up and a raw session as the raw samples would ${TestTypes.EXTERNAL}`, async () => {
      const max = await run(
        q({ source: 'car_samples', field: 'position', aggregation: 'max', sessions: [S1, S2] }),
        BOTH,
      );
      const avg = await run(
        q({ source: 'car_samples', field: 'position', aggregation: 'avg', sessions: [S1, S2] }),
        BOTH,
      );

      expect(max).to.deep.include({ shape: 'rows' });
      const total = (r: ExploreResult) => rowsOf(r).reduce((n, row) => n + row.samples, 0);
      expect(Math.max(...rowsOf(max).map((r) => r.value!))).to.equal(samplesBefore.max);
      expect(total(avg)).to.equal(samplesBefore.n);
      const weighted = rowsOf(avg).reduce((s, r) => s + r.value! * r.samples, 0) / total(avg);
      expect(weighted).to.be.closeTo(samplesBefore.avg, 1e-9);
    });

    it(`draws samples along the lap axis from the stats rows ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'car_samples',
          field: 'position',
          aggregation: 'count',
          sessions: [S2],
          axis: 'lap',
        }),
        new Map([[S2, 'all']]),
      );

      expect(seriesOf(result)[0].points).to.deep.equal([
        { x: 1, y: 10 },
        { x: 2, y: 10 },
        { x: 3, y: 10 },
      ]);
    });

    it(`ranks lines by their overall value and marks the cut ${TestTypes.EXTERNAL}`, async () => {
      const result = await run(
        q({
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          groupBy: ['driver'],
          axis: 'lap',
          topK: { k: 2, order: 'asc' },
        }),
      );

      expect(seriesOf(result).map((s) => s.groups[0].label)).to.deep.equal(['Sam', 'Alice']);
      expect(result.cut).to.deep.equal({ lines: { shown: 2, total: 4 } });
    });
  });

  describe('gap fields', () => {
    const S3 = 'explore-gaps:0';
    const S4 = 'explore-gaps-rolled:0';
    /** Each tick of S3 and S4, as the session explorer folds it: car 2 alone in its class, one null gap. */
    let ticks: RawSample[][];

    before(async function () {
      if (!DATABASE_URL) return this.skip();
      await pool.query(
        `INSERT INTO sessions (session_key, track_name, started_at, ended_at)
         VALUES ($1, 'Spa', now() - interval '2 hours', now()), ($2, 'Spa', now() - interval '2 hours', now())`,
        [S3, S4],
      );
      const cars = new PersistenceQueue(createPgWriter(pool));
      for (const key of [S3, S4]) {
        for (const [carIdx, classId] of [
          [0, 1],
          [1, 1],
          [2, 2],
        ] as const) {
          cars.enqueue({
            kind: 'session_car',
            sessionKey: key,
            carIdx,
            carClassId: classId,
            carClassName: `C${classId}`,
            carNumber: `${carIdx}`,
            teamName: null,
          });
        }
      }
      await cars.flush();

      const t0 = Date.now() - 3_600_000;
      ticks = [];
      for (let i = 0; i < 40; i++) {
        const order = i % 7 < 3 ? [0, 1, 2] : [1, 0, 2];
        const gaps = [0, 1.5 + (i % 5) * 0.1, 4 + i * 0.05];
        const tick: RawSample[] = order.map((carIdx, p) => ({
          ts: t0 + i * 5000,
          carIdx,
          lap: 1 + Math.floor(i / 10),
          lapDistPct: (i % 10) / 10 + 0.03,
          position: p + 1,
          classPosition: carIdx === 2 ? 1 : p + 1,
          gapToLeader: i === 13 && carIdx === 1 ? null : gaps[p],
          carClassId: carIdx === 2 ? 2 : 1,
        }));
        ticks.push(tick);
        for (const key of [S3, S4]) {
          for (const c of tick) {
            await pool.query(
              `INSERT INTO car_samples (session_key, car_idx, ts, lap, lap_dist_pct, position, class_position, gap_to_leader, driver_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'D')`,
              [
                key,
                c.carIdx,
                new Date(t0 + i * 5000),
                c.lap,
                c.lapDistPct,
                c.position,
                c.classPosition,
                c.gapToLeader,
              ],
            );
          }
        }
      }
      const rollupPool = new pg.Pool({ connectionString: DATABASE_URL });
      const rollup = new SampleRollup(
        'unused',
        silentLogger,
        { liveKeys: () => [] },
        {},
        () => rollupPool,
      );
      await rollup.rollUp(S4);
      await rollup.stop();
      await pool.query('DELETE FROM car_samples WHERE session_key = $1', [S4]);
    });

    /** The mean of one car's gaps over the ticks, as `computeIntervals` gives them. */
    const expected = (
      carIdx: number,
      scope: 'overall' | 'class',
      pick: 'gapAhead' | 'gapBehind',
    ) => {
      const values = ticks
        .map((tick) => computeIntervals(tick, scope).get(carIdx)?.[pick] ?? null)
        .filter((v): v is number => v !== null);
      return { avg: values.reduce((a, b) => a + b, 0) / values.length, n: values.length };
    };
    const gapOf = (field: string, carIdx: number, sessions = [S3]) =>
      run(
        q({
          source: 'car_samples',
          field,
          aggregation: 'avg',
          sessions,
          filter: { cars: [carIdx] },
        }),
        new Map(sessions.map((k) => [k, 'all' as const])),
      );

    for (const [field, scope, pick, carIdx] of [
      ['gap_ahead', 'overall', 'gapAhead', 1],
      ['gap_ahead', 'overall', 'gapAhead', 2],
      ['gap_behind', 'overall', 'gapBehind', 0],
      ['class_gap_ahead', 'class', 'gapAhead', 1],
      ['class_gap_behind', 'class', 'gapBehind', 0],
    ] as const) {
      it(`gives ${field} for car ${carIdx} as the session explorer worked it out ${TestTypes.EXTERNAL}`, async () => {
        const result = await gapOf(field, carIdx);
        const want = expected(carIdx, scope, pick);

        expect(result.shape).to.equal('value');
        if (result.shape !== 'value') return;
        expect(result.samples).to.equal(want.n);
        expect(result.value).to.be.closeTo(want.avg, 1e-4);
      });
    }

    const along = (field: string, aggregation: string, session: string) =>
      run(
        q({
          source: 'car_samples',
          field,
          aggregation,
          sessions: [session],
          filter: { cars: [1] },
          axis: 'lapDistance',
        }),
        new Map([[session, 'all' as const]]),
      );

    for (const aggregation of ['avg', 'min', 'max']) {
      it(`draws position by lap distance the same before and after the rollup (${aggregation}) ${TestTypes.EXTERNAL}`, async () => {
        const raw = seriesOf(await along('position', aggregation, S3));
        const rolled = seriesOf(await along('position', aggregation, S4));

        expect(raw[0].points).to.have.length(40);
        expect(raw[0].points[0]).to.deep.equal({ x: 1, y: 2 });
        expect(rolled).to.deep.equal(raw);
      });
    }

    it(`draws the gap ahead by lap distance the same before and after the rollup ${TestTypes.EXTERNAL}`, async () => {
      const raw = seriesOf(await along('gap_ahead', 'avg', S3));
      const rolled = seriesOf(await along('gap_ahead', 'avg', S4));

      expect(rolled[0].points.map((p) => p.x)).to.deep.equal(raw[0].points.map((p) => p.x));
      rolled[0].points.forEach((p, i) =>
        expect(p.y).to.be.closeTo(raw[0].points[i].y as number, 1e-4),
      );
    });

    it(`picks the caller's car and the car ahead of it at the session's end ${TestTypes.EXTERNAL}`, async () => {
      const standings = await service.finishedStandings(S3);
      const picks = new Map([[S3, resolvePicks(['player', 'ahead'], S3, 0, standings)]]);
      const query = q({
        source: 'car_samples',
        field: 'gap_to_leader',
        aggregation: 'avg',
        sessions: [S3],
        filter: { cars: ['player', 'ahead'] },
        groupBy: ['car'],
        axis: 'lapDistance',
      });

      const lines = seriesOf(await service.run(1, query, new Map([[S3, 'all']]), picks));

      expect(lines.map((l) => [l.carIdx, l.pick])).to.have.deep.members([
        [0, ['player']],
        [1, ['ahead']],
      ]);
    });

    it(`places a pit stop by where the car was when it entered ${TestTypes.EXTERNAL}`, async () => {
      const { rows } = await pool.query(
        'SELECT ts FROM car_samples WHERE session_key = $1 AND car_idx = 0 ORDER BY ts OFFSET 15 LIMIT 1',
        [S3],
      );
      await pool.query(
        `INSERT INTO pit_stops (session_key, car_idx, lap, entered_at, exited_at, duration_s)
         VALUES ($1, 0, 2, $2, $2::timestamptz + interval '30 seconds', 30.04)`,
        [S3, new Date(rows[0].ts.getTime() + 1000)],
      );
      const query = q({
        source: 'car_samples',
        field: 'position',
        aggregation: 'avg',
        sessions: [S3],
        filter: { cars: [0] },
        axis: 'lapDistance',
        markers: ['pits'],
      });

      const result = await run(query, new Map([[S3, 'all']]));

      expect(result.shape === 'series' && result.markers).to.deep.equal([
        { kind: 'pits', sessionKey: S3, carIdx: 0, x: 2.5, label: 'Pit · 30.0 s' },
      ]);
    });

    it(`works out the cars ahead and behind around a given car at the session's end ${TestTypes.EXTERNAL}`, async () => {
      // At the last tick (i = 39) the order is car 1, car 0, car 2.
      const standings = await service.finishedStandings(S3);
      const around = resolvePicks(['ahead', 'behind'], S3, 0, standings);
      expect(around.byCar).to.deep.equal(
        new Map([
          [1, ['ahead']],
          [2, ['behind']],
        ]),
      );
    });

    it(`gives no class gap to a car alone in its class ${TestTypes.EXTERNAL}`, async () => {
      expect(await gapOf('class_gap_ahead', 2)).to.deep.include({ value: null, samples: 0 });
    });

    it(`reads a rolled-up session's gaps from its stored points ${TestTypes.EXTERNAL}`, async () => {
      const { rows } = await pool.query(
        `SELECT avg(gap_ahead)::float8 AS v, count(gap_ahead)::int AS n FROM car_sample_buckets
          WHERE session_key = $1 AND car_idx = 1`,
        [S4],
      );
      const result = await gapOf('gap_ahead', 1, [S4]);

      expect(rows[0].n).to.be.greaterThan(0);
      expect(result).to.deep.include({ samples: rows[0].n });
      if (result.shape === 'value') expect(result.value).to.be.closeTo(rows[0].v, 1e-4);
    });
  });

  describe('live results', () => {
    const S5 = 'explore-live:0';
    let liveService: ExploreService;
    let signals: ExploreSignals;
    let queue: PersistenceQueue;
    const published: unknown[] = [];

    before(async function () {
      if (!DATABASE_URL) return this.skip();
      await pool.query(
        `INSERT INTO sessions (session_key, track_name, started_at) VALUES ($1, 'Spa', now())`,
        [S5],
      );
      signals = new ExploreSignals(
        { publish: (_k, e) => published.push(e), subscribers: () => 1 },
        2_000,
      );
      queue = new PersistenceQueue(createPgWriter(pool), {
        onWritten: (b) => signals.onWritten(b),
      });
      liveService = new ExploreService(DATABASE_URL!, silentLogger, CONFIG);
      liveService.attachLive({ isLive: (k) => k === S5, versionsOf: (k) => signals.versionsOf(k) });
    });

    after(async () => {
      signals?.stop();
      await liveService?.stop();
    });

    const lapOf = (lap: number, lapTime: number): PersistRecord => ({
      kind: 'lap',
      record: {
        sessionKey: S5,
        carIdx: 0,
        driverId: 'A',
        lap,
        lapTime,
        fuelStart: null,
        fuelEnd: null,
        fuelUsed: null,
        validForFuel: false,
        validForPace: true,
        exclusions: [],
        completedAt: Date.now() - 1000 + lap,
      },
    });
    const best = () =>
      liveService.run(
        1,
        q({ source: 'laps', field: 'lap_time', aggregation: 'min', sessions: [S5] }),
        new Map([[S5, 'all']]),
      );

    it(`gives a new lap to a rerun once its batch is written, and says so ${TestTypes.EXTERNAL}`, async () => {
      queue.enqueue(lapOf(1, 95));
      await queue.flush();
      const first = await best();

      queue.enqueue(lapOf(2, 91));
      await queue.flush();
      const second = await best();

      expect(first).to.deep.include({ live: true, value: 95, versions: { [S5]: { laps: 1 } } });
      expect(second).to.deep.include({ value: 91, versions: { [S5]: { laps: 2 } } });
      expect(published).to.have.length(1);
      expect(published[0]).to.deep.include({ type: 'explore:changed' });
    });
  });

  describe('HTTP API', () => {
    let server: Server;
    let base: string;
    const post = (query: unknown) =>
      fetch(`${base}/api/explore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query }),
      });

    before(async () => {
      const jane = (
        await pool.query<{ id: number }>(
          `INSERT INTO users (sub, "displayName", public_id) VALUES ('jane', 'Jane', 'pub-jane') RETURNING id`,
        )
      ).rows[0].id;
      await pool.query(
        `INSERT INTO user_sessions (user_id, session_key, source, car_idx) VALUES ($1, $2, 'client', 0)`,
        [jane, S1],
      );
      const app = express();
      app.explore = service;
      app.logger = silentLogger as never;
      app.config = {
        getSection: () =>
          AuthConfigSchema.parse({
            callbackUrl: 'http://localhost:3000/api/v1/auth/code',
            adminGroup: 'admins',
          }),
      } as never;
      // The caller's bindings, as UserSessionsDao.carsFor answers them.
      app.dao = {
        userSessions: {
          carsFor: async (userId: number, key: string) => {
            const { rows } = await pool.query(
              'SELECT car_idx FROM user_sessions WHERE user_id = $1 AND session_key = $2',
              [userId, key],
            );
            return rows.length ? rows.map((r) => r.car_idx as number) : null;
          },
        },
      } as never;
      app.use(express.json());
      app.use(
        '/api/explore',
        createExploreRouter({
          requireUser: (req, _res, next) => {
            req.user = { id: jane, groups: [] } as never;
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
      server?.close();
    });

    it(`runs a member's query over their newest session with their car's data ${TestTypes.EXTERNAL}`, async () => {
      const res = await post({
        source: 'laps',
        field: 'fuel_used',
        aggregation: 'sum',
        groupBy: ['car'],
      });
      const body = (await res.json()) as ExploreResult;

      expect(res.status).to.equal(200);
      expect(body).to.deep.include({ sessions: [S1], carDataLimited: true });
      expect(rowsOf(body).map((r) => [r.groups[0].id, r.value])).to.deep.equal([['0', 14]]);
    });

    it(`answers 404 for a session the member is not bound to ${TestTypes.EXTERNAL}`, async () => {
      const res = await post({
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        sessions: [S1, S2],
      });

      expect(res.status).to.equal(404);
    });

    it(`answers 400 with each problem keyed by path ${TestTypes.EXTERNAL}`, async () => {
      const res = await post({ source: 'laps', field: 'lap_time', aggregation: 'avg', rolling: 3 });
      const body = (await res.json()) as { details: { errors: Record<string, string> } };

      expect(res.status).to.equal(400);
      expect(body.details.errors).to.have.property('rolling');
    });

    it(`gives the catalogue ${TestTypes.EXTERNAL}`, async () => {
      const res = await fetch(`${base}/api/explore/catalogue`);
      const body = (await res.json()) as { sources: { name: string }[] };

      expect(body.sources.map((s) => s.name)).to.include('car_samples');
    });
  });
});
