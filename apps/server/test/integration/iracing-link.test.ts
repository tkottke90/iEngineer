/**
 * Linking an iRacing account through a registered desktop client, against real PostgreSQL
 * (Docs/Specs/iracing-account-link.md §4): the migration, the client registry, every linking rule and accepting a
 * pending account another user owns.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/iracing-link.test.ts
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import pg from 'pg';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import type { Contract } from '../../src/prisma/contract.js';
import type { Db } from '../../src/prisma/db.js';
import { ClientDao } from '../../src/dao/clients.dao.js';
import { UserDao } from '../../src/dao/users.dao.js';
import { ClientRegistry } from '../../src/entities/client-registry.js';
import { IracingLinker } from '../../src/entities/iracing-linker.js';
import { publicIdOf } from '../../src/entities/public-id.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const silent = { info() {}, warn() {}, error() {}, debug() {} } as unknown as NamespacedLogger;

const JANES_RIG = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
const JOHNS_RIG = '0b9e8d7c-6a5b-4c3d-8e2f-9a8b7c6d5e4f';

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

/** A live session event from `clientId` whose player is customer `playerId`, named `name`. */
function sighting(clientId: string, playerId: number, name: string): SessionEvent {
  return {
    active: true,
    ts: 1_000,
    client_id: clientId,
    track_name: 'limerock',
    player_car_name: 'Mazda MX-5',
    player_car_idx: 0,
    session_type: 'Race',
    wall_clock_time: '12:00',
    player_user_id: playerId,
    drivers: [{ car_idx: 0, user_name: name, user_id: playerId }],
  } as SessionEvent;
}

describe('iRacing account linking (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let users: UserDao;
  let registry: ClientRegistry;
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

  const account = async (id: number) =>
    (
      await pool.query(
        'SELECT iracing_id, iracing_name, iracing_pending_id, iracing_pending_name, iracing_pending_reason FROM users WHERE id = $1',
        [id],
      )
    ).rows[0];

  beforeEach(async () => {
    await pool.query('DELETE FROM users');
    jane = await insertUser('jane', 'Jane');
    john = await insertUser('john', 'John');
    registry = new ClientRegistry(ClientDao.createInstance(db), silent);
  });

  it(`should register clients in PostgreSQL and load them back ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(JANES_RIG, jane);
    await registry.register(JOHNS_RIG, john);
    const fresh = new ClientRegistry(ClientDao.createInstance(db), silent);
    await fresh.load();
    expect(fresh.ownerOf(JANES_RIG)).to.equal(jane);
    expect(fresh.ownerOf(JOHNS_RIG)).to.equal(john);
  });

  it(`should move a client registered from another account ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(JANES_RIG, jane);
    await registry.register(JANES_RIG, john);
    const { rows } = await pool.query('SELECT user_id FROM clients WHERE client_id = $1', [
      JANES_RIG,
    ]);
    expect(rows).to.deep.equal([{ user_id: john }]);
  });

  it(`should keep a client when someone else unregisters it ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(JANES_RIG, jane);
    await registry.unregister(JANES_RIG, john);
    const { rows } = await pool.query('SELECT user_id FROM clients');
    expect(rows).to.deep.equal([{ user_id: jane }]);
  });

  it(`should drop a user's clients with the user ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(JANES_RIG, jane);
    await pool.query('DELETE FROM users WHERE id = $1', [jane]);
    const { rows } = await pool.query('SELECT * FROM clients');
    expect(rows).to.deep.equal([]);
  });

  it(`should link, refresh, hold a different account and hold a taken one ${TestTypes.EXTERNAL}`, async () => {
    expect(await users.noteIracing(jane, '1000', 'Jane Doe')).to.equal('linked');
    expect(await users.noteIracing(jane, '1000', 'Jane D. Doe')).to.equal('same');
    expect(await users.noteIracing(jane, '2000', 'Jane Alt')).to.equal('different');
    expect(await account(jane)).to.deep.equal({
      iracing_id: '1000',
      iracing_name: 'Jane D. Doe',
      iracing_pending_id: '2000',
      iracing_pending_name: 'Jane Alt',
      iracing_pending_reason: 'different',
    });

    expect(await users.noteIracing(john, '1000', 'Jane D. Doe')).to.equal('taken');
    expect(await account(john)).to.deep.equal({
      iracing_id: null,
      iracing_name: null,
      iracing_pending_id: '1000',
      iracing_pending_name: 'Jane D. Doe',
      iracing_pending_reason: 'taken',
    });
  });

  it(`should move a taken account to the user who accepts it ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane Doe');
    await users.noteIracing(john, '1000', 'Jane Doe');

    const accepted = await users.acceptIracing(john);

    expect(accepted?.user.iracing_id).to.equal('1000');
    expect(await account(john)).to.deep.equal({
      iracing_id: '1000',
      iracing_name: 'Jane Doe',
      iracing_pending_id: null,
      iracing_pending_name: null,
      iracing_pending_reason: null,
    });
    expect((await account(jane)).iracing_id).to.equal(null);
  });

  it(`should accept nothing when nothing is pending ${TestTypes.EXTERNAL}`, async () => {
    expect(await users.acceptIracing(jane)).to.equal(null);
  });

  it(`should unlink and dismiss ${TestTypes.EXTERNAL}`, async () => {
    await users.noteIracing(jane, '1000', 'Jane Doe');
    await users.noteIracing(jane, '2000', 'Jane Alt');
    await users.dismissIracing(jane);
    expect((await account(jane)).iracing_pending_id).to.equal(null);
    await users.unlinkIracing(jane);
    expect(await account(jane)).to.deep.include({ iracing_id: null, iracing_name: null });
  });

  it(`should link through a registered client's session event ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(JANES_RIG, jane);
    const linker = new IracingLinker(registry, users, silent);

    await linker.seen(JANES_RIG, sighting(JANES_RIG, 1000, 'Jane Doe'));
    await linker.seen(JOHNS_RIG, sighting(JOHNS_RIG, 2000, 'John Smith'));

    expect(await account(jane)).to.deep.include({ iracing_id: '1000', iracing_name: 'Jane Doe' });
    expect((await account(john)).iracing_id).to.equal(null);
  });
});
