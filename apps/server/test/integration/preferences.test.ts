/**
 * The user's chosen name, preferences and clients' last-seen time against real PostgreSQL
 * (Docs/Specs/preferences.md §1): the migration's columns and defaults, the preferences merge and the names other
 * users see.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/preferences.test.ts
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import pg from 'pg';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import type { Contract } from '../../src/prisma/contract.js';
import type { Db } from '../../src/prisma/db.js';
import { ClientDao } from '../../src/dao/clients.dao.js';
import { UserDao } from '../../src/dao/users.dao.js';
import { shownNameOf } from '../../src/dto/users.dto.js';
import { publicIdOf } from '../../src/entities/public-id.js';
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

describe('Preferences (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let users: UserDao;
  let jane: number;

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
  });

  after(async () => {
    await db?.runtime().close();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM users');
    jane = (
      await pool.query<{ id: number }>(
        'INSERT INTO users (sub, "displayName", public_id) VALUES ($1, $2, $3) RETURNING id',
        ['jane', 'Jane', publicIdOf('jane')],
      )
    ).rows[0].id;
  });

  it(`should give a user no chosen name and no stored preferences ${TestTypes.EXTERNAL}`, async () => {
    const { rows } = await pool.query('SELECT chosen_name, preferences FROM users WHERE id = $1', [
      jane,
    ]);

    expect(rows[0]).to.deep.equal({ chosen_name: null, preferences: {} });
  });

  it(`should give a client no last-seen time ${TestTypes.EXTERNAL}`, async () => {
    await pool.query('INSERT INTO clients (client_id, user_id) VALUES ($1, $2)', [
      '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f',
      jane,
    ]);

    const { rows } = await pool.query('SELECT last_seen_at FROM clients');

    expect(rows[0].last_seen_at).to.equal(null);
  });

  it(`should merge patches into the stored preferences ${TestTypes.EXTERNAL}`, async () => {
    await users.updatePreferences(jane, { streaming: { url: 'https://s.lan/live.m3u8' } });
    await users.updatePreferences(jane, { streaming: { enabled: false } });

    const { rows } = await pool.query('SELECT preferences FROM users WHERE id = $1', [jane]);
    expect(rows[0].preferences).to.deep.equal({
      streaming: { url: 'https://s.lan/live.m3u8', enabled: false },
    });
  });

  it(`should keep both of two patches sent at once ${TestTypes.EXTERNAL}`, async () => {
    await Promise.all([
      users.updatePreferences(jane, { streaming: { url: 'https://s.lan/live.m3u8' } }),
      users.updatePreferences(jane, { streaming: { enabled: false } }),
    ]);

    const { rows } = await pool.query('SELECT preferences FROM users WHERE id = $1', [jane]);
    expect(rows[0].preferences).to.deep.equal({
      streaming: { url: 'https://s.lan/live.m3u8', enabled: false },
    });
  });

  it(`should reset a preference to its default with null ${TestTypes.EXTERNAL}`, async () => {
    await users.updatePreferences(jane, { streaming: { enabled: false } });
    await users.updatePreferences(jane, { streaming: { enabled: null } });

    const { rows } = await pool.query('SELECT preferences FROM users WHERE id = $1', [jane]);
    expect(rows[0].preferences).to.deep.equal({});
  });

  it(`should set and clear the chosen name, leaving the stored one ${TestTypes.EXTERNAL}`, async () => {
    const chosen = await users.setChosenName(jane, 'Speedy J');
    expect(chosen && shownNameOf(chosen)).to.equal('Speedy J');

    const cleared = await users.setChosenName(jane, null);
    expect(cleared && shownNameOf(cleared)).to.equal('Jane');
  });

  it(`should list a user's clients newest first and record when they were seen ${TestTypes.EXTERNAL}`, async () => {
    const clients = ClientDao.createInstance(db);
    await clients.register('6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f', jane);
    await clients.register('7a2d3e5f-9b8c-4d4e-8f3a-2b3c4d5e6f70', jane);
    const at = new Date('2026-12-18T21:00:00.000Z');

    await clients.touchLastSeen(['6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f'], at);

    const rows = await clients.findByUser(jane);
    expect(rows.map((c) => [c.clientId, c.lastSeenAt?.toISOString() ?? null])).to.deep.equal([
      ['7a2d3e5f-9b8c-4d4e-8f3a-2b3c4d5e6f70', null],
      ['6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f', '2026-12-18T21:00:00.000Z'],
    ]);
  });
});
