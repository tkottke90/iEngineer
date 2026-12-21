/**
 * Schedules against real PostgreSQL (Docs/Specs/schedule-core.md §1, §2, schedule-signup.md): what stubs cannot
 * prove. Writes to one schedule happen one at a time under its row lock, a write commits with its log entries and
 * clears or not at all, and deleting a schedule takes its members and log with it.
 *
 * It drops every contract table and Prisma's migration record before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/schedules.test.ts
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
import { SchedulesDao } from '../../src/dao/schedules.dao.js';
import { UserSessionsDao } from '../../src/dao/user-sessions.dao.js';
import { ScheduleActualsService } from '../../src/entities/schedules/actuals-service.js';
import { ScheduleForecastService } from '../../src/entities/schedules/forecast-service.js';
import { ScheduleOffPlan } from '../../src/entities/schedules/off-plan-watcher.js';
import { suggestionsOf } from '@iracing-engineer/types';
import { ScheduleService } from '../../src/entities/schedules/schedule-service.js';
import { isScheduleError } from '../../src/errors/schedule-error.js';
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

describe('Schedules (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let db: Db;
  let dao: SchedulesDao;
  let service: ScheduleService;
  let tom: number;
  let ben: number;
  let eric: number;

  const addUser = async (sub: string, name: string): Promise<number> =>
    (
      await pool.query<{ id: number }>(
        `INSERT INTO users (sub, "displayName", public_id) VALUES ($1, $2, $3) RETURNING id`,
        [sub, name, sub.padEnd(16, '0')],
      )
    ).rows[0].id;

  const count = async (table: string, scheduleId: number): Promise<number> =>
    Number(
      (await pool.query(`SELECT count(*) AS n FROM ${table} WHERE schedule_id = $1`, [scheduleId]))
        .rows[0].n,
    );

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
    dao = SchedulesDao.createInstance(db);
    service = new ScheduleService(dao);
  });

  after(async () => {
    await db?.runtime().close();
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM schedules');
    await pool.query("DELETE FROM stints WHERE session_key LIKE '9001:%'");
    await pool.query("DELETE FROM laps WHERE session_key LIKE '9001:%'");
    await pool.query("DELETE FROM car_incidents WHERE session_key LIKE '9001:%'");
    await pool.query("DELETE FROM race_events WHERE session_key LIKE '9001:%'");
    await pool.query("DELETE FROM sessions WHERE session_key LIKE '9001:%'");
    await pool.query('DELETE FROM users');
    tom = await addUser('tom', 'Tom');
    ben = await addUser('ben', 'Ben');
    eric = await addUser('eric', 'Eric');
  });

  it(`should give two people joining at once different colours ${TestTypes.EXTERNAL}`, async () => {
    const { id, invitePath } = await service.create(tom);
    const token = invitePath.split('/').pop()!;

    await Promise.all([service.join(token, ben), service.join(token, eric)]);

    const { members } = await service.get(id, tom);
    expect(members).to.have.length(3);
    expect(new Set(members.map((m) => m.colour)).size).to.equal(3);
    expect(await count('schedule_changes', id)).to.equal(3);
  });

  it(`should roll a change back when its log entry cannot be written ${TestTypes.EXTERNAL}`, async () => {
    const { id } = await service.create(tom);

    const failed = await dao
      .write(id, async (w) => {
        await w.update({ stintMin: 60 });
        // The scope check refuses this entry, so the update must not land either.
        await w.log([
          {
            userId: tom,
            scope: 'nonsense' as 'setup',
            kind: 'setting',
            target: 'stintMin',
            before: null,
            after: 60,
          },
        ]);
      })
      .then(
        () => null,
        (err: unknown) => err,
      );

    expect(failed).to.be.instanceOf(Error);
    expect((await service.get(id, tom)).stintMin).to.equal(null);
  });

  it(`should delete a schedule's members and log with it ${TestTypes.EXTERNAL}`, async () => {
    const { id, invitePath } = await service.create(tom);
    await service.join(invitePath.split('/').pop()!, ben);
    await service.patch(id, tom, { stintMin: 55 });

    await service.remove(id, tom);

    expect(await count('schedule_members', id)).to.equal(0);
    expect(await count('schedule_changes', id)).to.equal(0);
  });

  it(`should list by status, then the latest edit, with who made it ${TestTypes.EXTERNAL}`, async () => {
    const older = await service.create(tom);
    const newer = await service.create(tom);
    const signup = await service.create(tom);
    await service.setStatus(signup.id, tom, 'signup_open');
    await service.patch(older.id, tom, { name: 'Spa 24' });

    const list = await service.list(tom);

    expect(list.map((s) => s.id)).to.deep.equal([signup.id, older.id, newer.id]);
    expect(list[1].lastEdit.by).to.equal('Tom');
    expect(await service.list(ben)).to.deep.equal([]);
  });

  it(`should page the change log by group, newest first ${TestTypes.EXTERNAL}`, async () => {
    const { id } = await service.create(tom);
    await service.patch(id, tom, { durationMin: 1440, stintMin: 55, lapTimeMs: 105_000 });
    await service.patch(id, tom, { name: 'Spa 24' });

    const first = await service.changes(id, tom, { before: null, after: null }, 2);
    expect(first.groups.map((g) => g.entries.map((e) => e.target))).to.deep.equal([
      ['name'],
      ['durationMin', 'stintMin', 'lapTimeMs'],
    ]);
    expect(first.next).to.be.a('string');

    const second = await service.changes(id, tom, { before: BigInt(first.next!), after: null }, 2);
    expect(second.groups.map((g) => g.entries[0].kind)).to.deep.equal(['created']);
    expect(second.next).to.equal(null);

    const newer = await service.changes(
      id,
      tom,
      { before: null, after: BigInt(second.groups[0].id) },
      5,
    );
    expect(newer.groups).to.have.length(2);
    expect((await service.get(id, tom)).lastGroupId).to.equal(first.groups[0].id);
  });
  it(`should land two members' writes to different positions at once ${TestTypes.EXTERNAL}`, async () => {
    const { id, invitePath } = await service.create(tom);
    await service.join(invitePath.split('/').pop()!, ben);
    await service.patch(id, tom, { durationMin: 360, stintMin: 60 });

    await Promise.all([
      service.setPosition(id, tom, 1, 'driver', tom),
      service.setPosition(id, ben, 2, 'driver', ben),
      service.setPosition(id, ben, 1, 'spotter', ben),
    ]);

    const { positions } = await service.get(id, tom);
    expect(positions).to.deep.equal([
      { slotNo: 1, role: 'driver', userId: tom },
      { slotNo: 1, role: 'spotter', userId: ben },
      { slotNo: 2, role: 'driver', userId: ben },
    ]);
  });

  it(`should clear the names on removed slots in the same write as the change ${TestTypes.EXTERNAL}`, async () => {
    const { id } = await service.create(tom);
    await service.patch(id, tom, { durationMin: 360, stintMin: 60 });
    await service.setPosition(id, tom, 5, 'driver', tom);
    await service.setPosition(id, tom, 6, 'spotter', tom);
    await service.setPosition(id, tom, 2, 'driver', tom);

    await service.patch(id, tom, { durationMin: 240 });

    const { positions } = await service.get(id, tom);
    expect(positions.map((p) => p.slotNo)).to.deep.equal([2]);
    // The change and the names it cleared are one group, so one undo puts them all back.
    const [shrink] = (await service.changes(id, tom, { before: null, after: null }, 1)).groups;
    expect(shrink.scope).to.equal('setup');
    expect(shrink.entries.map((e) => [e.kind, e.target, e.after])).to.deep.equal([
      ['setting', 'durationMin', 240],
      ['position', 'slot:5:driver', null],
      ['position', 'slot:6:spotter', null],
    ]);
  });

  it(`should copy the saved driving preferences when joining ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(`UPDATE users SET preferences = $1 WHERE id = $2`, [
      { driving: { preferredHours: [9, 10], timeZone: 'Europe/London', targetStints: 3 } },
      ben,
    ]);
    const { id, invitePath } = await service.create(tom);
    await service.join(invitePath.split('/').pop()!, ben);

    const member = (await service.get(id, ben)).members.find((m) => m.userId === ben)!;
    expect(member).to.include({ timeZone: 'Europe/London', targetStints: 3, preferencesSet: true });
    expect(member.preferredHours).to.deep.equal([9, 10]);
  });
  it(`should undo a change with its undo group and undone_by committed together ${TestTypes.EXTERNAL}`, async () => {
    const { id } = await service.create(tom);
    await service.patch(id, tom, { durationMin: 360, stintMin: 60 });
    await service.setPosition(id, tom, 3, 'driver', tom);
    await service.setPosition(id, tom, 6, 'driver', tom);
    await service.patch(id, tom, { durationMin: 240 });
    const [shrink] = (await service.changes(id, tom, { before: null, after: null }, 1)).groups;

    await service.undo(id, tom, BigInt(shrink.id));

    const detail = await service.get(id, tom);
    expect(detail.durationMin).to.equal(360);
    expect(detail.positions.map((p) => p.slotNo)).to.deep.equal([3, 6]);
    const [undo, undone] = (await service.changes(id, tom, { before: null, after: null }, 2))
      .groups;
    expect(undo).to.include({ action: 'undo', reverts: shrink.id });
    expect(undone.undoneBy?.groupId).to.equal(undo.id);
  });

  it(`should give a linked subsession's sessions to the wanted members only ${TestTypes.EXTERNAL}`, async () => {
    for (const key of ['9001:0', '9001:2', '9002:0']) {
      await pool.query(`INSERT INTO sessions (session_key, started_at) VALUES ($1, now())`, [key]);
    }
    const access = UserSessionsDao.createInstance(db);
    const rows = async () =>
      (
        await pool.query<{ user_id: number; session_key: string; car_idx: number | null }>(
          `SELECT user_id, session_key, car_idx FROM user_sessions WHERE source = 'schedule'
           ORDER BY user_id, session_key`,
        )
      ).rows;

    await access.syncSchedule('9001', [
      { userId: tom, carIdx: 7 },
      { userId: ben, carIdx: 7 },
    ]);
    expect(await rows()).to.deep.equal([
      { user_id: tom, session_key: '9001:0', car_idx: 7 },
      { user_id: tom, session_key: '9001:2', car_idx: 7 },
      { user_id: ben, session_key: '9001:0', car_idx: 7 },
      { user_id: ben, session_key: '9001:2', car_idx: 7 },
    ]);

    await access.syncSchedule('9001', [{ userId: tom, carIdx: 8 }]);
    expect(await rows()).to.deep.equal([
      { user_id: tom, session_key: '9001:0', car_idx: 8 },
      { user_id: tom, session_key: '9001:2', car_idx: 8 },
    ]);
  });

  it(`should read a linked schedule's actuals from its Race session, frozen at End race ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(
      `INSERT INTO sessions (session_key, session_type, started_at) VALUES ('9001:2', 'Race', now() - interval '3 hours')`,
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, laps)
       VALUES ('9001:2', 7, 1, '1001', now() - interval '3 hours', now() - interval '2 hours', 28),
              ('9001:2', 7, 2, '1002', now() - interval '2 hours', NULL, NULL)`,
    );
    const { id } = await service.create(tom);
    await service.patch(id, tom, {
      name: 'Spa 24',
      startsAt: new Date().toISOString(),
      durationMin: 600,
    });
    await service.link(id, tom, { next: true });
    await service.bindLink(id, '9001');
    await service.setLinkCar(id, '9001', 7);
    const actuals = new ScheduleActualsService(DATABASE_URL!, {
      schedules: service,
      dao,
      session: () => null,
      logger: { warn: () => {} } as never,
    });
    try {
      const first = await actuals.actualsFor(id, tom);
      expect(first.session).to.equal('9001:2');
      expect(first.periods.map((p) => [p.slotNo, p.laps, p.running])).to.deep.equal([
        [1, 28, false],
        [2, 0, true],
      ]);
      await service.goLive(id, tom);
      await service.endRace(id, tom, 'Spa 24');
      const frozen = await actuals.actualsFor(id, tom);
      expect(frozen.periods.at(-1)!.endedAt).to.not.equal(null);
    } finally {
      await actuals.stop();
    }
  });

  it(`should set, replace and remove a correction, each logged and never undone ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(
      `INSERT INTO sessions (session_key, session_type, started_at) VALUES ('9001:2', 'Race', now() - interval '3 hours')`,
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, laps)
       VALUES ('9001:2', 7, 1, '1001', now() - interval '3 hours', NULL, 28)`,
    );
    const { id } = await service.create(tom);
    await service.patch(id, tom, {
      startsAt: new Date().toISOString(),
      durationMin: 600,
      stintMin: 60,
    });
    await service.link(id, tom, { next: true });
    await service.bindLink(id, '9001');
    await service.setLinkCar(id, '9001', 7);
    const actuals = new ScheduleActualsService(DATABASE_URL!, {
      schedules: service,
      dao,
      session: () => null,
      logger: { warn: () => {} } as never,
    });
    const DRIVER = { target: 'stint', key: '1', field: 'driver' } as const;
    try {
      // Eric is not on the roster.
      const stranger = await actuals.correct(id, tom, DRIVER, eric).catch((e: unknown) => e);
      expect(isScheduleError(stranger) && stranger.code).to.equal('invalid');
      const set = await actuals.correct(id, tom, DRIVER, tom);
      expect(set.periods[0]!.driver).to.deep.equal({ userId: tom, name: 'Tom' });
      expect(set.periods[0]!.manual.driver?.by).to.equal('Tom');
      // A second value replaces the first in place.
      const replaced = await actuals.correct(id, tom, { ...DRIVER, field: 'slot' }, 3);
      expect(replaced.periods[0]!.slotNo).to.equal(3);
      await actuals.correct(id, tom, { ...DRIVER, field: 'slot' }, 2);
      expect(await count('schedule_corrections', id)).to.equal(2);
      const { rows: logged } = await pool.query<{ id: string; group_id: string; after: unknown }>(
        `SELECT id, group_id, after FROM schedule_changes WHERE schedule_id = $1 AND kind = 'correction' ORDER BY id`,
        [id],
      );
      expect(logged.map((r) => r.after)).to.deep.equal([tom, 3, 2]);
      const undo = await service
        .undo(id, tom, BigInt(logged[0]!.group_id))
        .catch((e: unknown) => e);
      expect(isScheduleError(undo)).to.equal(true);
      const back = await actuals.correct(id, tom, DRIVER, null);
      expect(back.periods[0]!.driver?.userId).to.not.equal(tom);
      expect(back.periods[0]!.manual.driver).to.equal(undefined);
      expect(await count('schedule_corrections', id)).to.equal(1);
    } finally {
      await actuals.stop();
    }
  });

  it(`should forecast a linked race from its laps and planned end, and undo an opt-out ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(
      `INSERT INTO sessions (session_key, session_type, started_at, planned_end_at)
       VALUES ('9001:2', 'Race', now() - interval '1 hour', now() + interval '3 hours')`,
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, laps)
       VALUES ('9001:2', 7, 1, '1001', now() - interval '1 hour', NULL, 30)`,
    );
    await pool.query(
      `INSERT INTO laps (session_key, car_idx, lap, lap_time, valid_for_fuel, valid_for_pace, completed_at)
       SELECT '9001:2', 7, n, 115, true, true, now() - interval '1 hour' + n * interval '2 minutes'
         FROM generate_series(1, 5) AS n`,
    );
    const { id } = await service.create(tom);
    await service.patch(id, tom, {
      startsAt: new Date(Date.now() - 3_600_000).toISOString(),
      durationMin: 240,
      stintMin: 60,
      lapTimeMs: 120_000,
    });
    await service.link(id, tom, { next: true });
    await service.bindLink(id, '9001');
    await service.setLinkCar(id, '9001', 7);
    const actuals = new ScheduleActualsService(DATABASE_URL!, {
      schedules: service,
      dao,
      session: () => null,
      logger: { warn: () => {} } as never,
    });
    const forecast = new ScheduleForecastService({ schedules: service, actuals });
    try {
      const f = await forecast.forecastFor(id, tom);
      expect(f.basis).to.equal('race');
      expect(f.raceEnd.source).to.equal('session');
      expect(f.lapTime).to.include({ workingMs: 115_000, source: 'observed' });
      expect(f.slots[0]!.state).to.equal('running');
      expect(f.fairShare.drivers[0]).to.include({ userId: tom, optedOut: false });

      await service.setFairShareOptOut(id, tom, tom, true);
      const out = await forecast.forecastFor(id, tom);
      expect(out.fairShare.drivers[0]).to.include({ optedOut: true, warning: false });
      const { groups } = await service.changes(id, tom, { before: null, after: null }, 1);
      await service.undo(id, tom, BigInt(groups[0]!.id));
      const back = await service.get(id, tom);
      expect(back.members[0]!.fairShareOptOut).to.equal(false);
    } finally {
      await actuals.stop();
    }
  });

  it(`should go off plan when contact costs more than the threshold, logged and never undone ${TestTypes.EXTERNAL}`, async () => {
    await pool.query(
      `INSERT INTO sessions (session_key, session_type, started_at, planned_end_at)
       VALUES ('9001:2', 'Race', now() - interval '1 hour', now() + interval '3 hours')`,
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, laps)
       VALUES ('9001:2', 7, 1, '1001', now() - interval '1 hour', NULL, 25)`,
    );
    // Contact 15 min ago: the count rose, the car went off track 3 s later and is still slow.
    await pool.query(
      `INSERT INTO car_incidents (session_key, car_idx, ts, delta, source)
       VALUES ('9001:2', 7, now() - interval '15 minutes', 4, 'driver')`,
    );
    await pool.query(
      `INSERT INTO race_events (session_key, ts, type, car_idx, payload) VALUES
         ('9001:2', now() - interval '15 minutes' + interval '3 seconds', 'hero:status_change', 7,
          '{"carIdx":7,"from":"racing","to":"off_track"}'),
         ('9001:2', now() - interval '14 minutes', 'hero:status_change', 7,
          '{"carIdx":7,"from":"off_track","to":"slow"}')`,
    );
    const { id } = await service.create(tom);
    await service.patch(id, tom, {
      startsAt: new Date(Date.now() - 3_600_000).toISOString(),
      durationMin: 240,
      stintMin: 60,
      lapTimeMs: 120_000,
    });
    await service.link(id, tom, { next: true });
    await service.bindLink(id, '9001');
    await service.setLinkCar(id, '9001', 7);
    await service.goLive(id, tom);
    const actuals = new ScheduleActualsService(DATABASE_URL!, {
      schedules: service,
      dao,
      session: () => null,
      logger: { warn: () => {} } as never,
    });
    const forecast = new ScheduleForecastService({ schedules: service, actuals });
    const live = (await dao.linkedSchedule(id))!;
    const watcher = new ScheduleOffPlan({
      forecast,
      schedules: service,
      links: { get: () => live, live: () => [live] },
      logger: { warn: () => {} } as never,
    });
    const heard: string[] = [];
    watcher.onTransition((t) => heard.push(`${t.from}>${t.to}`));
    try {
      const f = await forecast.forecastFor(id, tom);
      expect(f.plan.running?.costS).to.be.greaterThan(14 * 60);
      expect(f.plan.state).to.equal('off');

      await watcher.evaluate(id);
      await watcher.evaluate(id);
      expect(heard).to.deep.equal(['on>off']);
      const { rows } = await pool.query<{ plan_state: string; off_plan_since: Date | null }>(
        'SELECT plan_state, off_plan_since FROM schedules WHERE id = $1',
        [id],
      );
      expect(rows[0]!.plan_state).to.equal('off');
      expect(rows[0]!.off_plan_since).to.be.instanceOf(Date);
      expect((await forecast.forecastFor(id, tom)).plan.since).to.equal(
        rows[0]!.off_plan_since!.toISOString(),
      );
      const { groups } = await service.changes(id, tom, { before: null, after: null }, 1);
      expect(groups[0]!.entries.map((e) => [e.kind, e.after])).to.deep.equal([
        ['plan_state', 'off'],
      ]);
      const undo = await service.undo(id, tom, BigInt(groups[0]!.id)).catch((e: unknown) => e);
      expect(isScheduleError(undo)).to.equal(true);
    } finally {
      watcher.stop();
      await actuals.stop();
    }
  });

  it(`should pin, undo and restore pins, and refuse a driven slot ${TestTypes.EXTERNAL}`, async () => {
    const { id } = await service.create(tom);
    await service.patch(id, tom, { durationMin: 360, stintMin: 60 });
    const point = BigInt((await service.get(id, tom)).lastGroupId);
    await service.setPin(id, tom, 3, true);
    expect((await service.get(id, tom)).pins).to.deep.equal([3]);
    const pinned = BigInt((await service.get(id, tom)).lastGroupId);
    await service.undo(id, tom, pinned);
    expect((await service.get(id, tom)).pins).to.deep.equal([]);
    await service.setPin(id, tom, 4, true);
    await service.restore(id, tom, point);
    expect((await service.get(id, tom)).pins).to.deep.equal([]);

    await service.setLockedThrough(id, 2);
    const driven = await service.setPin(id, tom, 2, true).catch((e: unknown) => e);
    expect(isScheduleError(driven) && driven.code).to.equal('conflict');
    const position = await service.setPosition(id, tom, 1, 'driver', tom).catch((e: unknown) => e);
    expect(isScheduleError(position) && position.code).to.equal('conflict');
  });

  it(`should apply a way to adjust, come back on plan, and undo it ${TestTypes.EXTERNAL}`, async () => {
    // 75 min in, slot 1 has 20 of its 30 laps: the forecast is 35 min behind, past the 10 min threshold.
    await pool.query(
      `INSERT INTO sessions (session_key, session_type, started_at, planned_end_at)
       VALUES ('9001:2', 'Race', now() - interval '75 minutes', now() + interval '165 minutes')`,
    );
    await pool.query(
      `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, laps)
       VALUES ('9001:2', 7, 1, '1001', now() - interval '75 minutes', NULL, 20)`,
    );
    const { id } = await service.create(tom);
    await service.patch(id, tom, {
      startsAt: new Date(Date.now() - 75 * 60_000).toISOString(),
      durationMin: 240,
      stintMin: 60,
      lapTimeMs: 120_000,
    });
    await service.link(id, tom, { next: true });
    await service.bindLink(id, '9001');
    await service.setLinkCar(id, '9001', 7);
    await service.goLive(id, tom);
    const actuals = new ScheduleActualsService(DATABASE_URL!, {
      schedules: service,
      dao,
      session: () => null,
      logger: { warn: () => {} } as never,
    });
    const forecast = new ScheduleForecastService({ schedules: service, actuals });
    // What the binder would hold: reloaded before each evaluation, as a schedule change reloads it.
    let current = (await dao.linkedSchedule(id))!;
    const watcher = new ScheduleOffPlan({
      forecast,
      schedules: service,
      links: { get: () => current, live: () => [current] },
      logger: { warn: () => {} } as never,
    });
    const evaluate = async () => {
      current = (await dao.linkedSchedule(id))!;
      await watcher.evaluate(id);
    };
    try {
      await evaluate();
      expect((await service.get(id, tom)).lockedThrough).to.equal(1);
      const plan = async () =>
        (
          await pool.query<{ plan_state: string }>(
            'SELECT plan_state FROM schedules WHERE id = $1',
            [id],
          )
        ).rows[0]!.plan_state;
      expect(await plan()).to.equal('off');

      const detail = await service.get(id, tom);
      const [keep] = suggestionsOf({
        detail,
        actuals: await actuals.actualsFor(id, tom),
        forecast: await forecast.forecastFor(id, tom),
        now: new Date().toISOString(),
      });
      expect(keep!.kind).to.equal('keep');
      await service.replan(id, tom, {
        suggestion: 'keep',
        basedOn: detail.lastGroupId,
        slots: keep!.slots,
        positions: [],
      });
      expect((await service.get(id, tom)).slotPlan).to.deep.equal(keep!.slots);
      expect(Math.abs((await forecast.forecastFor(id, tom)).plan.driftMin ?? 99)).to.be.at.most(1);
      await evaluate();
      expect(await plan()).to.equal('on');

      const { groups } = await service.changes(id, tom, { before: null, after: null }, 5);
      const replan = groups.find((g) => g.action === 'replan')!;
      await service.undo(id, tom, BigInt(replan.id));
      expect((await service.get(id, tom)).slotPlan).to.equal(null);
      await evaluate();
      expect(await plan()).to.equal('off');
    } finally {
      watcher.stop();
      await actuals.stop();
    }
  });

  it(`should arm, bind, go live and end the race, with the link not undoable ${TestTypes.EXTERNAL}`, async () => {
    const { id } = await service.create(tom);
    await service.patch(id, tom, {
      name: 'Spa 24',
      startsAt: '2027-01-23T12:00:00Z',
      durationMin: 1440,
    });
    await service.link(id, tom, { next: true });
    expect((await service.get(id, tom)).link).to.include({ state: 'armed' });
    expect(await service.bindLink(id, '9001')).to.equal(true);
    const linked = await service.get(id, tom);
    expect(linked.link).to.include({ state: 'linked', sessionBase: '9001' });
    const [bound] = (await service.changes(id, tom, { before: null, after: null }, 1)).groups;
    expect(bound.entries[0]).to.include({ kind: 'link' });
    expect(bound.undo.ok).to.equal(false);

    await service.goLive(id, tom);
    await service.endRace(id, tom, 'Spa 24');
    expect((await service.get(id, tom)).status).to.equal('completed');
  });

  it(`should apply a generated plan as one group that names its candidate and undoes ${TestTypes.EXTERNAL}`, async () => {
    const { id } = await service.create(tom);
    await service.patch(id, tom, { durationMin: 180, stintMin: 60 });
    const before = await service.get(id, tom);
    const positions = [1, 2, 3].map((slotNo) => ({ slotNo, role: 'driver' as const, userId: tom }));
    await service.applyPlan(id, tom, {
      mode: 'fill',
      candidate: 'preferences',
      basedOn: before.lastGroupId,
      positions,
    });

    const [applied] = (await service.changes(id, tom, { before: null, after: null }, 1)).groups;
    expect(applied).to.include({ action: 'generate', candidate: 'preferences' });
    expect(applied.entries).to.have.length(3);
    // The same candidates again are out of date now.
    const stale = await service
      .applyPlan(id, tom, {
        mode: 'fill',
        candidate: 'even',
        basedOn: before.lastGroupId,
        positions,
      })
      .catch((e: unknown) => e);
    expect(isScheduleError(stale) && stale.code).to.equal('conflict');

    await service.undo(id, tom, BigInt(applied.id));
    expect((await service.get(id, tom)).positions).to.deep.equal([]);
  });

  it(`should let one of an undo and an edit to the same position win, and refuse the other cleanly ${TestTypes.EXTERNAL}`, async () => {
    const { id, invitePath } = await service.create(tom);
    await service.join(invitePath.split('/').pop()!, ben);
    await service.patch(id, tom, { durationMin: 360, stintMin: 60 });
    await service.setPosition(id, tom, 1, 'driver', tom);
    const [set] = (await service.changes(id, tom, { before: null, after: null }, 1)).groups;

    const results = await Promise.allSettled([
      service.undo(id, tom, BigInt(set.id)),
      service.setPosition(id, ben, 1, 'driver', ben),
    ]);

    const [undo, edit] = results;
    expect(edit.status).to.equal('fulfilled');
    if (undo.status === 'rejected') {
      // The edit committed first, so the undo was refused for it.
      expect((undo.reason as { code?: string }).code).to.equal('conflict');
      expect((await service.get(id, tom)).positions).to.deep.equal([
        { slotNo: 1, role: 'driver', userId: ben },
      ]);
    } else {
      // The undo committed first; the edit then set Ben on the empty position.
      expect((await service.get(id, tom)).positions).to.deep.equal([
        { slotNo: 1, role: 'driver', userId: ben },
      ]);
    }
  });
});
