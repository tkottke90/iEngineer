/**
 * Each registered client's own Redis user, against real PostgreSQL and a real Redis running infra/redis/start.sh
 * (Docs/Specs/client-redis-credentials.md): what the user may do, a new password at every registration, unregistering
 * closing the connection, and the rebuild restoring a user Redis lost (as after a restart).
 *
 * Needs a DISPOSABLE database (DATABASE_TEST_URL, a name ending in `_test`; every table is dropped) and a throwaway
 * Redis started through start.sh, reached as its server user (REDIS_ACL_TEST_URL, e.g.
 * redis://iengineer-server:<password>@127.0.0.1:6392). Skipped when either is unset.
 *
 *   DATABASE_TEST_URL=… REDIS_ACL_TEST_URL=… npx mocha --no-config --node-option import=tsx \
 *     test/integration/client-credentials.test.ts
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import { Redis } from 'ioredis';
import pg from 'pg';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { NamespacedLogger } from '@tkottke90/logger';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import type { Contract } from '../../src/prisma/contract.d.js';
import type { Db } from '../../src/prisma/db.js';
import { ClientDao } from '../../src/dao/clients.dao.js';
import { ClientCredentials, issue, usernameOf } from '../../src/entities/client-credentials.js';
import { ClientRegistry } from '../../src/entities/client-registry.js';
import { publicIdOf } from '../../src/entities/public-id.js';
import { TestTypes } from '../helpers/test-types.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const REDIS_URL = process.env.REDIS_ACL_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
const silent = { info() {}, warn() {}, error() {}, debug() {} } as unknown as NamespacedLogger;

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

/** A connection as the client's user, failing fast instead of retrying. */
function connectAs(password: string): Redis {
  const url = new URL(REDIS_URL!);
  url.username = usernameOf(CLIENT);
  url.password = password;
  return new Redis(url.href, {
    retryStrategy: () => null,
    maxRetriesPerRequest: 0,
    lazyConnect: true,
  });
}

describe('client Redis credentials (PostgreSQL + Redis ACL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let server: Redis;
  let registry: ClientRegistry;
  let credentials: ClientCredentials;
  let userId: number;
  const open: Redis[] = [];

  /** Registers the client as the route does and answers its password. */
  async function register(): Promise<string> {
    const { password, hash } = issue();
    await registry.register(CLIENT, userId, hash);
    await credentials.apply(CLIENT, password);
    return password;
  }

  before(async function () {
    if (!DATABASE_URL || !REDIS_URL) return this.skip();
    const name = decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1));
    if (!name.endsWith('_test'))
      throw new Error(`DATABASE_TEST_URL must name a _test database (got "${name}")`);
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
    server = new Redis(REDIS_URL);
    const dao = ClientDao.createInstance(db);
    registry = new ClientRegistry(dao, silent);
    credentials = new ClientCredentials({
      redis: server,
      hashes: () => dao.findAllWithHashes(),
      logger: silent,
    });
    userId = (
      await pool.query<{ id: number }>(
        'INSERT INTO users (sub, "displayName", public_id) VALUES ($1, $2, $3) RETURNING id',
        ['jane', 'Jane', publicIdOf('jane')],
      )
    ).rows[0].id;
  });

  afterEach(() => {
    for (const c of open.splice(0)) c.disconnect();
  });

  after(async () => {
    await server?.call('ACL', 'DELUSER', usernameOf(CLIENT)).catch(() => undefined);
    server?.disconnect();
    await db?.runtime().close();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  it(`should let the client publish telemetry and nothing of the server's ${TestTypes.EXTERNAL}`, async () => {
    const client = connectAs(await register());
    open.push(client);
    await client.connect();

    expect(
      await client.xadd('iracing:telemetry:live', 'MAXLEN', '~', '100', '*', 'Speed', '1'),
    ).to.be.a('string');
    const denied = await client
      .hset('hub:session-members:1:0', '7', '0')
      .catch((e: unknown) => String(e));
    expect(denied).to.match(/NOPERM/);
  });

  it(`should let the client use its own OBS channels and no other client's ${TestTypes.EXTERNAL}`, async () => {
    const client = connectAs(await register());
    open.push(client);
    await client.connect();
    const other = '00000000-0000-4000-8000-000000000000';
    const refused = (p: Promise<unknown>) =>
      p.then(
        () => 'allowed',
        (e: unknown) => String(e),
      );

    expect(await client.publish(`obs:state:${CLIENT}`, '{}')).to.be.a('number');
    expect(await client.publish(`obs:ack:${CLIENT}`, '{}')).to.be.a('number');
    expect(await refused(client.publish(`obs:state:${other}`, '{}'))).to.match(/NOPERM/);
    expect(await refused(client.publish(`obs:ack:${other}`, '{}'))).to.match(/NOPERM/);
    expect(await refused(client.publish(`obs:command:${CLIENT}`, '{}'))).to.match(/NOPERM/);
    expect(await refused(client.subscribe(`obs:command:${other}`))).to.match(/NOPERM/);
    expect(await client.subscribe(`obs:command:${CLIENT}`)).to.equal(1);
  });

  it(`should give a new password at every registration and refuse the old one ${TestTypes.EXTERNAL}`, async () => {
    const first = await register();
    const second = await register();

    const old = connectAs(first);
    open.push(old);
    // ioredis reports the refused AUTH as an `error` event; connect() only says the connection closed.
    const refused: string[] = [];
    old.on('error', (e: unknown) => refused.push(String(e)));
    expect(
      await old.connect().then(
        () => 'connected',
        () => 'refused',
      ),
    ).to.equal('refused');
    expect(refused.join(' ')).to.match(/WRONGPASS/);
    const fresh = connectAs(second);
    open.push(fresh);
    await fresh.connect();
    expect(await fresh.ping()).to.equal('PONG');
  });

  it(`should close the client's connection when it is unregistered ${TestTypes.EXTERNAL}`, async () => {
    const client = connectAs(await register());
    open.push(client);
    await client.connect();
    const closed = new Promise<void>((resolve) => client.once('end', () => resolve()));

    await registry.unregister(CLIENT, userId);
    await credentials.revoke(CLIENT);

    await closed;
    expect(client.status).to.equal('end');
  });

  it(`should restore a user Redis lost, so the client's password works again ${TestTypes.EXTERNAL}`, async () => {
    const password = await register();
    await server.call('ACL', 'DELUSER', usernameOf(CLIENT)); // what a Redis restart does to it

    await credentials.rebuild();

    const client = connectAs(password);
    open.push(client);
    await client.connect();
    expect(await client.ping()).to.equal('PONG');
  });

  it(`should remove the user of a client that is no longer registered ${TestTypes.EXTERNAL}`, async () => {
    await register();
    await pool.query('DELETE FROM clients WHERE client_id = $1', [CLIENT]);

    await credentials.rebuild();

    const users = (await server.call('ACL', 'USERS')) as string[];
    expect(users).to.not.include(usernameOf(CLIENT));
    expect(users).to.include('iracing-client');
  });
});
