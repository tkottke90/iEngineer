/**
 * Schedule turn alerts against real PostgreSQL (Docs/Specs/discord-schedule-alerts.md §6): the migration, the alert
 * rows, the account link and the alerting schedules.
 *
 * It drops every contract table before and after, so it needs a DISPOSABLE database: DATABASE_TEST_URL must name a
 * database whose name ends in `_test`. It is skipped when DATABASE_TEST_URL is unset.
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
import { ScheduleAlertsDao } from '../../src/dao/schedule-alerts.dao.js';
import { SchedulesDao } from '../../src/dao/schedules.dao.js';
import { UserDao } from '../../src/dao/users.dao.js';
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

describe('Schedule alerts (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let dao: ScheduleAlertsDao;
  let schedules: SchedulesDao;
  let users: UserDao;
  let jane: number;
  let john: number;
  let scheduleId: number;

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    const name = decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1));
    if (!name.endsWith('_test')) {
      throw new Error(`DATABASE_TEST_URL must name a database ending in _test (got "${name}")`);
    }
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await dropAll(pool);
    migrate(DATABASE_URL);
    db = postgres({
      contract: contractFromJson<Contract>(contractJson),
      url: DATABASE_URL,
    }) as unknown as Db;
    dao = ScheduleAlertsDao.createInstance(db);
    schedules = SchedulesDao.createInstance(db);
    users = UserDao.createInstance(db);
  });

  beforeEach(async function () {
    if (!DATABASE_URL) return this.skip();
    await pool.query('DELETE FROM schedules');
    await pool.query('DELETE FROM users');
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO users (sub, "displayName", public_id) VALUES ('jane', 'Jane', 'p-jane'), ('john', 'John', 'p-john')
       RETURNING id`,
    );
    [jane, john] = rows.map((r) => r.id) as [number, number];
    scheduleId = await schedules.create({
      ownerId: jane,
      inviteToken: 'token',
      colour: '#000000',
      fields: {},
      changes: [],
    });
  });

  after(async () => {
    await db?.runtime().close();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  const start = new Date('2027-01-02T12:00:00Z');
  const claim = () =>
    dao.claim({
      scheduleId,
      userId: john,
      kind: 'turn',
      slots: [2, 3],
      start,
      channelId: '333333333333333333',
    });

  it(`should claim an alert unsent, then record its message ${TestTypes.EXTERNAL}`, async () => {
    const row = await claim();
    expect(row).to.include({ attempts: 0, messageId: null, sentAt: null });
    expect(row.slots).to.deep.equal([2, 3]);

    await dao.markSent(row.id, '444444444444444444', start);

    expect(await dao.findById(row.id)).to.include({ messageId: '444444444444444444' });
    expect(await dao.ofSchedule(scheduleId)).to.have.length(1);
  });

  it(`should record only the first acknowledgement ${TestTypes.EXTERNAL}`, async () => {
    const row = await claim();

    expect(await dao.ack(row.id, start)).to.equal(true);
    expect(await dao.ack(row.id, new Date())).to.equal(false);
    expect((await dao.findById(row.id))?.ackedAt?.toISOString()).to.equal(start.toISOString());
  });

  it(`should link a Discord account to one user only ${TestTypes.EXTERNAL}`, async () => {
    const account = { id: '555555555555555555', name: 'Sam' };

    expect(await users.setDiscord(jane, account)).to.equal('linked');
    expect(await users.setDiscord(john, account)).to.equal('taken');
    expect((await users.discordOf([jane, john])).get(jane)).to.deep.equal(account);

    await users.clearDiscord(jane);
    expect((await users.discordOf([jane])).size).to.equal(0);
  });

  it(`should list Final and Live schedules with a channel ${TestTypes.EXTERNAL}`, async () => {
    expect(await schedules.alerting()).to.deep.equal([]);

    await schedules.write(scheduleId, (w) =>
      w.update({ status: 'final', discordGuildId: '1', discordChannelId: '2' }),
    );

    expect((await schedules.alerting()).map((r) => r.id)).to.deep.equal([scheduleId]);
  });

  it(`should keep the repair questions asked ${TestTypes.EXTERNAL}`, async () => {
    const asks = { stops: [{ enteredAt: start.toISOString(), messageId: '1' }] };

    await schedules.saveRepairAsks(scheduleId, asks);

    expect((await schedules.detail(scheduleId))?.row.repairAsks).to.deep.equal(asks);
  });

  it(`should keep what the team was last told ${TestTypes.EXTERNAL}`, async () => {
    const announced = { at: null, slots: { 1: { driver: jane, spotter: null, start: null } } };

    await schedules.saveAnnounced(scheduleId, announced);

    expect((await schedules.detail(scheduleId))?.row.announced).to.deep.equal(announced);
  });

  it(`should keep the last good turn times ${TestTypes.EXTERNAL}`, async () => {
    const times = { at: start.toISOString(), turns: [] };

    await schedules.saveAlertTimes(scheduleId, times);

    const [row] = (await pool.query('SELECT alert_times FROM schedules')).rows;
    expect(row.alert_times).to.deep.equal(times);
  });
});
