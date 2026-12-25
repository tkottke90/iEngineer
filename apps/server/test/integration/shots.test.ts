/**
 * Saved shots and computer choices against real PostgreSQL (Docs/Specs/obs-shots.md): each user reaches only their own.
 *
 * Needs a DISPOSABLE database (DATABASE_TEST_URL, a name ending in `_test`; every table is dropped). Skipped when unset.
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
import { ShotsDao } from '../../src/dao/shots.dao.js';
import { TriggersDao } from '../../src/dao/triggers.dao.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const CONTENT = { obs: { scene: 'Pit Lane' }, camera: null };

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

describe('shots (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let dao: ShotsDao;
  let jane: number;
  let john: number;

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    const name = decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1));
    if (!name.endsWith('_test'))
      throw new Error(`DATABASE_TEST_URL must name a _test database (got "${name}")`);
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await dropAll(pool);
    execFileSync(
      'npx',
      ['prisma', 'db', 'migrate', '--db', DATABASE_URL, '--no-advance-ref', '--yes'],
      { cwd: SERVER_ROOT, env: { ...process.env, DATABASE_URL }, stdio: 'inherit' },
    );
    db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL,
    }) as unknown as Db;
    dao = ShotsDao.createInstance(db);
  });

  beforeEach(async function () {
    if (!DATABASE_URL) return this.skip();
    await pool.query('DELETE FROM users');
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO users (sub, "displayName", public_id) VALUES ('jane', 'Jane', 'p-jane'), ('john', 'John', 'p-john')
       RETURNING id`,
    );
    [jane, john] = rows.map((r) => r.id) as [number, number];
  });

  after(async () => {
    await db?.runtime().close();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  it(`should save, rename and list a user's shots in order ${TestTypes.EXTERNAL}`, async () => {
    expect(await dao.save(jane, null, 'Pit stop', CONTENT)).to.equal('saved');
    expect(await dao.save(jane, null, 'Racing', CONTENT)).to.equal('saved');
    const [first] = await dao.listByUser(jane);

    expect(await dao.save(jane, first!.id, 'Box box', CONTENT)).to.equal('saved');
    const rows = await dao.listByUser(jane);
    expect(rows.map((r) => r.name)).to.deep.equal(['Box box', 'Racing']);
    expect(rows[0]!.content).to.deep.equal(CONTENT);
  });

  it(`should refuse a name the user already has, not another's ${TestTypes.EXTERNAL}`, async () => {
    await dao.save(jane, null, 'Racing', CONTENT);
    expect(await dao.save(jane, null, 'Racing', CONTENT)).to.equal('name_taken');
    expect(await dao.save(john, null, 'Racing', CONTENT)).to.equal('saved');
  });

  it(`should not let one user change or delete another's ${TestTypes.EXTERNAL}`, async () => {
    await dao.save(jane, null, 'Racing', CONTENT);
    const [shot] = await dao.listByUser(jane);

    expect(await dao.save(john, shot!.id, 'Mine', CONTENT)).to.equal('missing');
    expect(await dao.delete(john, shot!.id)).to.equal(false);
    expect((await dao.listByUser(jane)).map((r) => r.name)).to.deep.equal(['Racing']);
    expect(await dao.delete(jane, shot!.id)).to.equal(true);
  });

  it(`should keep the computer choice, empty until made ${TestTypes.EXTERNAL}`, async () => {
    expect(await dao.computers(jane)).to.deep.equal({ obs: null, camera: null });
    await dao.setComputers(jane, { obs: 'a', camera: null });
    await dao.setComputers(jane, { obs: 'a', camera: 'b' });
    expect(await dao.computers(jane)).to.deep.equal({ obs: 'a', camera: 'b' });
  });

  it(`should keep a user's trigger rules in order, from nobody else's reach ${TestTypes.EXTERNAL}`, async () => {
    const triggers = TriggersDao.createInstance(db);
    const rule = {
      name: 'Pit',
      condition: { type: 'repairs' as const, seconds: 45 },
      shotId: 999,
      mode: 'switch' as const,
      enabled: true,
    };
    await triggers.add(jane, 1, { ...rule, name: 'Second' });
    await triggers.add(jane, 0, rule);
    const rows = await triggers.listByUser(jane);
    expect(rows.map((r) => r.name)).to.deep.equal(['Pit', 'Second']);
    expect(rows[0]!.condition).to.deep.equal(rule.condition);

    expect(await triggers.setEnabled(john, rows[0]!.id, false)).to.equal(false);
    expect(await triggers.delete(john, rows[0]!.id)).to.equal(false);
    expect(await triggers.delete(jane, rows[0]!.id)).to.equal(true);
  });

  it(`should default the scene delay to 0 and keep the computers when it is set ${TestTypes.EXTERNAL}`, async () => {
    expect(await dao.sceneDelay(jane)).to.equal(0);
    await dao.setComputers(jane, { obs: 'o', camera: 'c' });
    await dao.setSceneDelay(jane, 250);
    expect(await dao.sceneDelay(jane)).to.equal(250);
    expect(await dao.computers(jane)).to.deep.equal({ obs: 'o', camera: 'c' });
  });
});
