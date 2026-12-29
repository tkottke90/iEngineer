/**
 * A client removed on the web stays out until someone signs in on it again (Docs/Specs/contracts/desktop-identity.md),
 * against real PostgreSQL: the migration's table and the DAO's transaction.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/client-removals.test.ts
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
import { publicIdOf } from '../../src/entities/public-id.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

describe('Client removals (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let clients: ClientDao;
  let jane: number;
  let sam: number;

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
    db = postgres<Contract>({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL,
    }) as unknown as Db;
    clients = ClientDao.createInstance(db);
    const user = (sub: string) =>
      db.orm.public.Users.create({
        sub,
        publicId: publicIdOf(sub),
        displayName: sub,
        updatedAt: new Date(),
      });
    jane = (await user('jane')).id;
    sam = (await user('sam')).id;
  });

  after(async () => {
    if (!pool) return;
    await dropAll(pool);
    await pool.end();
  });

  it(`should leave no removal when the caller does not own the client ${TestTypes.EXTERNAL}`, async () => {
    await clients.register(CLIENT, jane);
    expect(await clients.removeAndRemember(CLIENT, sam)).to.equal(false);
    expect(await clients.isRemoved(CLIENT, sam)).to.equal(false);
    expect(await clients.findByUser(jane)).to.have.length(1);
  });

  it(`should remove the client and remember it for that user alone ${TestTypes.EXTERNAL}`, async () => {
    await clients.register(CLIENT, jane);
    expect(await clients.removeAndRemember(CLIENT, jane)).to.equal(true);
    expect(await clients.findByUser(jane)).to.have.length(0);
    expect(await clients.isRemoved(CLIENT, jane)).to.equal(true);
    expect(await clients.isRemoved(CLIENT, sam)).to.equal(false);
  });

  it(`should remember a second removal, and forget on request ${TestTypes.EXTERNAL}`, async () => {
    await clients.register(CLIENT, jane);
    expect(await clients.removeAndRemember(CLIENT, jane)).to.equal(true);
    await clients.clearRemoval(CLIENT, jane);
    expect(await clients.isRemoved(CLIENT, jane)).to.equal(false);
  });
});
