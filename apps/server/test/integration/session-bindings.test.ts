/**
 * Binding users to sessions against real PostgreSQL (Docs/Specs/session-bindings.md): the migration, the backfill when
 * an iRacing account is linked, an account moving between users, unlinking, bindings by client surviving, session lists
 * filtered per user, and the persistence writer's `user_session` record after its session.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha --no-config --node-option import=tsx test/integration/session-bindings.test.ts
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
import { UserDao } from '../../src/dao/users.dao.js';
import { UserSessionsDao } from '../../src/dao/user-sessions.dao.js';
import { listSessions } from '../../src/entities/metrics/queries.js';
import { publicIdOf } from '../../src/entities/public-id.js';
import { createPgWriter } from '../../src/utils/pg-writer.utils.js';
import type { PersistRecord } from '../../src/types/persist-records.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');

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

describe('session bindings (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let users: UserDao;
  let bindings: UserSessionsDao;
  let jane: number;
  let john: number;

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
    db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL,
    }) as unknown as Db;
    users = UserDao.createInstance(db);
    bindings = UserSessionsDao.createInstance(db);
  });

  after(async () => {
    await db?.runtime().close();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  const insertUser = async (sub: string, displayName: string) =>
    (
      await pool.query<{ id: number }>(
        'INSERT INTO users (sub, "displayName", public_id) VALUES ($1, $2, $3) RETURNING id',
        [sub, displayName, publicIdOf(sub)],
      )
    ).rows[0].id;

  const session = (key: string, startedMinutesAgo: number) =>
    pool.query(
      `INSERT INTO sessions (session_key, started_at) VALUES ($1, now() - make_interval(mins => $2))`,
      [key, startedMinutesAgo],
    );

  /** The user's bindings, as `session|source|car` strings in order. */
  const boundOf = async (userId: number) =>
    (
      await pool.query(
        'SELECT session_key, source, car_idx FROM user_sessions WHERE user_id = $1 ORDER BY session_key, source',
        [userId],
      )
    ).rows.map((r) => `${r.session_key}|${r.source}|${r.car_idx}`);

  beforeEach(async () => {
    await pool.query('DELETE FROM users');
    await pool.query('DELETE FROM sessions');
    await pool.query('DELETE FROM car_occupancy');
    await pool.query('DELETE FROM laps');
    await pool.query('DELETE FROM stints');
    jane = await insertUser('jane', 'Jane');
    john = await insertUser('john', 'John');

    // Account 1000 drove car 3 in a (occupancy), car 5 in b (a lap only, from before occupancy existed) and car 2 in
    // c (a stint only); its lap without a car in d is skipped.
    for (const [key, ago] of [
      ['a:0', 40],
      ['b:0', 30],
      ['c:0', 20],
      ['d:0', 10],
      ['e:0', 5],
    ] as const) {
      await session(key, ago);
    }
    await pool.query(
      `INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at) VALUES ('a:0', 3, '1000', 'Jane', now())`,
    );
    await pool.query(
      `INSERT INTO laps (session_key, car_idx, driver_id, lap, valid_for_fuel, valid_for_pace, completed_at)
       VALUES ('b:0', 5, '1000', 1, true, true, now()), ('d:0', -1, '1000', 1, true, true, now())`,
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at) VALUES ('c:0', 2, 1, '1000', now())`,
    );
  });

  it(`should bind a newly linked account to every session it drove in ${TestTypes.EXTERNAL}`, async () => {
    expect(await users.noteIracing(jane, '1000', 'Jane')).to.equal('linked');

    expect(await boundOf(jane)).to.deep.equal([
      'a:0|iracing_id|3',
      'b:0|iracing_id|5',
      'c:0|iracing_id|2',
    ]);
    expect(await bindings.carsFor(jane, 'a:0')).to.deep.equal([3]);
    expect(await bindings.carsFor(jane, 'd:0')).to.equal(null);
  });

  it(`should move the bindings with an account another user takes ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane');
    await users.noteIracing(john, '1000', 'Jane');

    const accepted = await users.acceptIracing(john);

    expect(accepted?.displaced).to.deep.equal({ userId: jane, iracingId: '1000' });
    expect(await boundOf(jane)).to.deep.equal([]);
    expect(await boundOf(john)).to.deep.equal([
      'a:0|iracing_id|3',
      'b:0|iracing_id|5',
      'c:0|iracing_id|2',
    ]);
  });

  it(`should keep the account's bindings and the client's on unlink ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane');
    await pool.query(
      `INSERT INTO user_sessions (user_id, session_key, source, car_idx) VALUES ($1, 'a:0', 'client', 3)`,
      [jane],
    );

    const unlinked = await users.unlinkIracing(jane);

    expect(unlinked?.before).to.equal('1000');
    expect(await boundOf(jane)).to.deep.equal([
      'a:0|client|3',
      'a:0|iracing_id|3',
      'b:0|iracing_id|5',
      'c:0|iracing_id|2',
    ]);
    expect(await bindings.carsFor(jane, 'b:0')).to.deep.equal([5]);
  });

  it(`should bind another user who links an unlinked account, keeping the first user's sessions ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane');
    await users.unlinkIracing(jane);

    expect(await users.noteIracing(john, '1000', 'Jane')).to.equal('linked');

    const linked = ['a:0|iracing_id|3', 'b:0|iracing_id|5', 'c:0|iracing_id|2'];
    expect(await boundOf(jane)).to.deep.equal(linked);
    expect(await boundOf(john)).to.deep.equal(linked);
  });

  it(`should add nothing twice when the same user links the account again ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane');
    await users.unlinkIracing(jane);

    await users.noteIracing(jane, '1000', 'Jane');

    expect(await boundOf(jane)).to.deep.equal([
      'a:0|iracing_id|3',
      'b:0|iracing_id|5',
      'c:0|iracing_id|2',
    ]);
  });

  it(`should list only the sessions a user is bound to, newest first ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane');

    const mine = await listSessions(pool, 30, { userId: jane });
    const all = await listSessions(pool, 30, 'all');

    expect(mine.map((s) => s.sessionKey)).to.deep.equal(['c:0', 'b:0', 'a:0']);
    expect(all.map((s) => s.sessionKey)).to.deep.equal(['e:0', 'd:0', 'c:0', 'b:0', 'a:0']);
  });

  it(`should write a binding in the same batch as its new session ${TestTypes.EXTERNAL}`, async () => {
    const write = createPgWriter(pool);
    const batch: PersistRecord[] = [
      { kind: 'user_session', sessionKey: 'new:0', userId: john, source: 'client', carIdx: 4 },
      {
        kind: 'session_start',
        sessionKey: 'new:0',
        startedAt: Date.now(),
        subSessionId: null,
        sessionId: null,
        sessionNum: 0,
        trackName: null,
        carName: null,
        sessionType: null,
      },
    ];

    await write(batch);
    await write(batch);

    expect(await boundOf(john)).to.deep.equal(['new:0|client|4']);
  });

  it(`should drop a user's bindings with the user ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane');
    await pool.query('DELETE FROM users WHERE id = $1', [jane]);

    expect((await pool.query('SELECT * FROM user_sessions')).rows).to.deep.equal([]);
  });
});
