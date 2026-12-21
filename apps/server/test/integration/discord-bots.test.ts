/**
 * Users' Discord bots against real PostgreSQL (Docs/Specs/discord-core.md §1): the migration, connecting and replacing a
 * bot, one application per user, and the row going with its user.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/discord-bots.test.ts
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
import { DiscordBotsDao } from '../../src/dao/discord-bots.dao.js';
import { isUniqueViolation } from '../../src/utils/sql-errors.utils.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');

const BOT = {
  applicationId: '1111111111111111111',
  publicKey: 'ab'.repeat(32),
  tokenEncrypted: 'v1.a.b.c',
  botName: 'Pit Wall',
};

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

describe('Discord bots (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let dao: DiscordBotsDao;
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
    dao = DiscordBotsDao.createInstance(db);
  });

  beforeEach(async function () {
    if (!DATABASE_URL) return this.skip();
    await pool.query('DELETE FROM discord_session_notices');
    await pool.query('DELETE FROM discord_bots');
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

  it(`should connect a bot and find it by user and by application ${TestTypes.EXTERNAL}`, async () => {
    await dao.connect(jane, BOT);

    expect(await dao.findByUser(jane)).to.include({ ...BOT, userId: jane, guildId: null });
    expect((await dao.findByApplication(BOT.applicationId))?.userId).to.equal(jane);
  });

  it(`should keep the destination when the token is replaced for the same application ${TestTypes.EXTERNAL}`, async () => {
    await dao.connect(jane, BOT);
    await dao.setDestination(jane, '2222222222222222222', '3333333333333333333');
    await dao.markTokenRejected(jane);

    await dao.connect(jane, { ...BOT, tokenEncrypted: 'v1.d.e.f' });

    expect(await dao.findByUser(jane)).to.include({
      tokenEncrypted: 'v1.d.e.f',
      channelId: '3333333333333333333',
      tokenRejectedAt: null,
    });
  });

  it(`should start over when another application is connected ${TestTypes.EXTERNAL}`, async () => {
    await dao.connect(jane, BOT);
    await dao.setDestination(jane, '2222222222222222222', '3333333333333333333');

    await dao.connect(jane, { ...BOT, applicationId: '9999999999999999999' });

    expect(await dao.findByUser(jane)).to.include({
      applicationId: '9999999999999999999',
      guildId: null,
      channelId: null,
    });
  });

  it(`should refuse an application another user has connected ${TestTypes.EXTERNAL}`, async () => {
    await dao.connect(jane, BOT);

    const err = await dao.connect(john, BOT).catch((e: unknown) => e);

    expect(isUniqueViolation(err)).to.equal(true);
  });

  it(`should claim a session's notice once, and only for that user ${TestTypes.EXTERNAL}`, async () => {
    expect(await dao.claimSessionNotice(jane, '90000001:0')).to.equal(true);
    expect(await dao.claimSessionNotice(jane, '90000001:0')).to.equal(false);
    expect(await dao.claimSessionNotice(john, '90000001:0')).to.equal(true);
    expect(await dao.claimSessionNotice(jane, '90000001:1')).to.equal(true);
  });

  it(`should record a test and its confirmation, and start over with the next test ${TestTypes.EXTERNAL}`, async () => {
    await dao.connect(jane, BOT);
    const sentAt = new Date('2026-12-21T18:00:00.000Z');
    await dao.setTest(jane, { nonce: 'n1', messageId: '4444444444444444444', sentAt });
    await dao.confirmTest(jane, { id: '42', name: 'Alex' });
    expect(await dao.findByUser(jane)).to.include({ testNonce: 'n1', confirmedByName: 'Alex' });

    await dao.setTest(jane, { nonce: 'n2', messageId: '5555555555555555555', sentAt });

    expect(await dao.findByUser(jane)).to.include({
      testNonce: 'n2',
      confirmedAt: null,
      confirmedByName: null,
    });
  });

  it(`should go with its user ${TestTypes.EXTERNAL}`, async () => {
    await dao.connect(jane, BOT);

    await pool.query('DELETE FROM users WHERE id = $1', [jane]);

    expect(await dao.findByUser(jane)).to.equal(null);
  });
});
