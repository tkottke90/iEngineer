/**
 * Agent tokens against real PostgreSQL (Docs/Specs/mcp-server.md): the migration, the limit under concurrency, revoking
 * and the last-web-use write.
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
import type { Contract } from '../../src/prisma/contract.js';
import type { Db } from '../../src/prisma/db.js';
import { McpTokensDao } from '../../src/dao/mcp-tokens.dao.js';
import { McpWebhooksDao } from '../../src/dao/mcp-webhooks.dao.js';
import { UserDao } from '../../src/dao/users.dao.js';
import { AgentTokens } from '../../src/entities/mcp/tokens.js';
import { publicIdOf } from '../../src/entities/public-id.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

describe('Agent tokens (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let users: UserDao;
  let tokens: AgentTokens;
  let jane: number;

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    const name = decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1));
    if (!name.endsWith('_test')) {
      throw new Error(`DATABASE_TEST_URL must name a database ending in _test (got "${name}")`);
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
    users = UserDao.createInstance(db);
    tokens = new AgentTokens(McpTokensDao.createInstance(db), users);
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

  const request = { name: 'Laptop', scopes: ['overlays:read' as const], days: 30 as const };

  it(`should make, verify and revoke a token ${TestTypes.EXTERNAL}`, async () => {
    await users.noteWebUse(jane, new Date());
    const made = await tokens.create(jane, request);
    if (made === 'limit') throw new Error('limit');

    expect(await tokens.verify(made.value)).to.include({ userId: jane });
    expect((await tokens.list(jane))[0].lastUsedAt).to.be.a('string');
    expect(await tokens.revoke(jane + 1, made.token.id)).to.equal(false);
    expect(await tokens.revoke(jane, made.token.id)).to.equal(true);
    expect(await tokens.verify(made.value)).to.equal(null);
  });

  it(`should record web use without moving updated_at ${TestTypes.EXTERNAL}`, async () => {
    const before = (await users.findById(jane))!;
    const at = new Date('2027-01-01T12:00:00.000Z');

    await users.noteWebUse(jane, at);

    const after = (await users.findById(jane))!;
    expect(after.lastWebUse).to.deep.equal(at);
    expect(after.updatedAt).to.deep.equal(before.updatedAt);
  });

  it(`should hold the limit when requests arrive together ${TestTypes.EXTERNAL}`, async () => {
    const results = await Promise.all(
      Array.from({ length: 15 }, () => tokens.create(jane, request)),
    );

    expect(results.filter((r) => r !== 'limit')).to.have.length(10);
    expect(await tokens.list(jane)).to.have.length(10);
  });

  it(`should delete a user's tokens with the user ${TestTypes.EXTERNAL}`, async () => {
    await tokens.create(jane, request);

    await pool.query('DELETE FROM users WHERE id = $1', [jane]);

    expect((await pool.query('SELECT 1 FROM mcp_tokens')).rowCount).to.equal(0);
  });

  it(`should keep one webhook a token and delete it with the token ${TestTypes.EXTERNAL}`, async () => {
    const made = await tokens.create(jane, request);
    if (made === 'limit') throw new Error('limit');
    const webhooks = McpWebhooksDao.createInstance(db);
    const hook = { tokenId: made.token.id, secret: 's', types: [] };

    await webhooks.set({ ...hook, url: 'https://a.example/' });
    await webhooks.delivered(hook.tokenId, new Date(), 'ok');
    await Promise.all([
      webhooks.set({ ...hook, url: 'https://b.example/', types: ['gap:battle'] }),
      webhooks.set({ ...hook, url: 'https://b.example/', types: ['gap:battle'] }),
    ]);

    expect(await webhooks.list()).to.have.length(1);
    expect(await webhooks.find(hook.tokenId)).to.include({
      url: 'https://b.example/',
      lastStatus: null,
    });
    await tokens.revoke(jane, hook.tokenId);
    expect(await webhooks.list()).to.deep.equal([]);
  });
});
