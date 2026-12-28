/**
 * The team report's records, the incident limits and a car's starting position against real PostgreSQL
 * (Docs/Specs/spotter-insights-views.md).
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`. It is skipped when DATABASE_TEST_URL is unset.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import pg from 'pg';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import type { Contract } from '../../src/prisma/contract.d.js';
import type { Db } from '../../src/prisma/db.js';
import { SchedulesDao } from '../../src/dao/schedules.dao.js';
import { TeamDao } from '../../src/dao/team.dao.js';
import { createPgWriter } from '../../src/utils/pg-writer.utils.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

describe('team report (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;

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
    execFileSync(
      'npx',
      ['prisma', 'db', 'migrate', '--db', DATABASE_URL, '--no-advance-ref', '--yes'],
      {
        cwd: SERVER_ROOT,
        env: { ...process.env, DATABASE_URL },
        stdio: 'inherit',
      },
    );
    db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL,
    }) as unknown as Db;
    await pool.query(
      `INSERT INTO sessions (session_key, session_type, started_at) VALUES ('t:0', 'Race', now())`,
    );
  });

  after(async () => {
    await db?.runtime().close();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  it(`should read a car's laps, stints, incidents and drivers ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(
      `INSERT INTO laps (session_key, car_idx, driver_id, lap, lap_time, valid_for_fuel, valid_for_pace, completed_at)
       VALUES ('t:0', 3, '1000', 1, 101.5, true, true, now())`,
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at) VALUES ('t:0', 3, 1, '1000', now())`,
    );
    await pool.query(
      `INSERT INTO car_incidents (session_key, car_idx, driver_id, ts, delta, source) VALUES ('t:0', 3, '1000', now(), 4, 'driver')`,
    );
    await pool.query(
      `INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at) VALUES ('t:0', 3, '1000', 'Jane', now())`,
    );

    const out = await new TeamDao(db).records('t:0', 3);

    expect(out.laps).to.deep.equal([{ driverId: '1000', lapTime: 101.5, validForPace: true }]);
    expect(out.stints[0]).to.include({ driverId: '1000', endedAt: null });
    expect(out.incidents[0]).to.include({ delta: 4 });
    expect([...out.seen]).to.deep.equal([['1000', 'Jane']]);
    expect(out.sessionType).to.equal('Race');
  });

  it(`should save, replace and remove a session's incident limits ${TestTypes.EXTERNAL}`, async () => {
    const dao = new TeamDao(db);
    await dao.saveLimits('t:0', { firstAt: 17, everyN: 8, dqAt: null });
    await dao.saveLimits('t:0', { firstAt: 20, everyN: null, dqAt: 40 });
    expect(await dao.limits('t:0')).to.deep.equal({ firstAt: 20, everyN: null, dqAt: 40 });

    await dao.saveLimits('t:0', null);
    expect(await dao.limits('t:0')).to.equal(null);
  });

  it(`should keep the first starting position written for a car ${TestTypes.EXTERNAL}`, async () => {
    const write = createPgWriter(pool);
    await write([
      {
        kind: 'session_car',
        sessionKey: 't:0',
        carIdx: 3,
        carClassId: 1,
        carClassName: 'GT3',
        carNumber: '3',
        teamName: 'Three',
      },
      { kind: 'car_start', sessionKey: 't:0', carIdx: 3, classPosition: 6, lap: 1 },
    ]);
    await write([{ kind: 'car_start', sessionKey: 't:0', carIdx: 3, classPosition: 2, lap: 9 }]);

    const { rows } = await pool.query(
      'SELECT start_class_position, start_lap FROM session_cars WHERE car_idx = 3',
    );
    expect(rows).to.deep.equal([{ start_class_position: 6, start_lap: 1 }]);
  });

  it(`should find no linked schedule for a car without one ${TestTypes.EXTERNAL}`, async () => {
    expect(await new SchedulesDao(db).linkedIdsFor('t', 3)).to.deep.equal([]);
  });
});
