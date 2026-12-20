import { expect } from 'chai';
import { restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { Db } from '../prisma/db.js';
import { isScheduleError } from '../errors/schedule-error.js';
import { SchedulesDao } from './schedules.dao.js';

// Contract: @prisma/orm-postgres 8.0.0-rc.43 collection API: where(object | fn), forUpdate(), orderBy([fn]),
// distinctOn(field), limit(n), first(), all(), create(), createAll() (lazy until awaited), upsert({ create, update,
// conflictOn }), where().update(), where().delete() (one row), where().deleteAll(), and interactive transactions
// (`db.transaction`).

/** A query chain whose every step returns itself; `first` and `all` resolve to the given rows. */
function chain(rows: { first?: unknown; all?: unknown[] } = {}) {
  const c: Record<string, SinonStub> = {};
  for (const step of ['where', 'forUpdate', 'orderBy', 'distinctOn', 'limit']) {
    c[step] = stub().returns(c);
  }
  c.first = stub().resolves(rows.first ?? null);
  c.all = stub().resolves(rows.all ?? []);
  c.update = stub().resolves({});
  c.delete = stub().resolves({});
  c.deleteAll = stub().resolves([]);
  return c;
}

function collection(rows: { first?: unknown; all?: unknown[] } = {}) {
  const q = chain(rows);
  return {
    q,
    where: stub().returns(q),
    create: stub(),
    createAll: stub().resolves([]),
    upsert: stub().resolves({}),
  };
}

/** What a `where`/`orderBy` lambda asked of the fields: `{ field, op, value }` or `{ field, dir }`. */
const FIELDS = new Proxy(
  {},
  {
    get: (_t, field) => ({
      in: (value: unknown) => ({ field, op: 'in', value }),
      lt: (value: unknown) => ({ field, op: 'lt', value }),
      gt: (value: unknown) => ({ field, op: 'gt', value }),
      asc: () => ({ field, dir: 'asc' }),
      desc: () => ({ field, dir: 'desc' }),
    }),
  },
);
const asked = (arg: unknown) =>
  typeof arg === 'function' ? (arg as (f: unknown) => unknown)(FIELDS) : arg;

const at = (iso: string) => new Date(iso);
const ROW = {
  id: 4,
  ownerId: 1,
  status: 'draft',
  inviteToken: 'tok',
  updatedAt: at('2026-12-18T10:00:00Z'),
};

describe('SchedulesDao', () => {
  let schedules: ReturnType<typeof collection>;
  let members: ReturnType<typeof collection>;
  let changes: ReturnType<typeof collection>;
  let groups: ReturnType<typeof collection>;
  let positions: ReturnType<typeof collection>;
  let users: ReturnType<typeof collection>;
  let corrections: ReturnType<typeof collection>;
  let pins: ReturnType<typeof collection>;
  let transaction: SinonStub;
  let dao: SchedulesDao;

  const build = () => {
    const orm = {
      public: {
        Schedules: schedules,
        ScheduleMembers: members,
        ScheduleChanges: changes,
        ScheduleChangeGroups: groups,
        SchedulePositions: positions,
        Users: users,
        ScheduleCorrections: corrections,
        SchedulePins: pins,
      },
    };
    transaction = stub().callsFake(async (fn: (tx: unknown) => unknown) => fn({ orm }));
    dao = SchedulesDao.createInstance({ orm, transaction } as unknown as Db);
  };

  beforeEach(() => {
    schedules = collection({ first: ROW });
    members = collection({ all: [{ scheduleId: 4, userId: 1, colour: '#60a5fa' }] });
    changes = collection();
    groups = collection();
    groups.create.resolves({ id: 31n });
    positions = collection({ all: [{ scheduleId: 4, slotNo: 1, role: 'driver', userId: 1 }] });
    users = collection();
    corrections = collection();
    pins = collection({
      all: [
        { scheduleId: 4, slotNo: 9 },
        { scheduleId: 4, slotNo: 3 },
      ],
    });
    build();
  });

  afterEach(() => restore());

  describe('#create', () => {
    it(`should create the schedule, its owner and its log in one transaction ${TestTypes.EXTERNAL}`, async () => {
      schedules.create.resolves({ id: 9 });
      const id = await dao.create({
        ownerId: 1,
        inviteToken: 'tok',
        colour: '#60a5fa',
        fields: { stintMin: 55 },
        changes: [
          { userId: 1, scope: 'setup', kind: 'created', target: null, before: null, after: null },
        ],
      });
      expect(id).to.equal(9);
      expect(transaction.calledOnce).to.equal(true);
      expect(schedules.create.firstCall.args[0]).to.deep.equal({
        stintMin: 55,
        ownerId: 1,
        inviteToken: 'tok',
      });
      expect(members.create.firstCall.args[0]).to.deep.equal({
        scheduleId: 9,
        userId: 1,
        colour: '#60a5fa',
      });
      expect(groups.create.firstCall.args[0]).to.deep.equal({
        scheduleId: 9,
        userId: 1,
        scope: 'setup',
        action: 'edit',
        revertsId: null,
        restoreToId: null,
        candidate: null,
      });
      expect(changes.createAll.firstCall.args[0]).to.deep.equal([
        {
          scheduleId: 9,
          groupId: 31n,
          userId: 1,
          scope: 'setup',
          kind: 'created',
          target: null,
          before: null,
          after: null,
        },
      ]);
    });
  });

  describe('#write', () => {
    it(`should lock the schedule's row and hand over its members ${TestTypes.EXTERNAL}`, async () => {
      const seen = await dao.write(4, async (w) => ({ row: w.row, members: w.members }));
      expect(schedules.where.firstCall.args[0]).to.deep.equal({ id: 4 });
      expect(schedules.q.forUpdate.calledOnce).to.equal(true);
      expect(members.where.firstCall.args[0]).to.deep.equal({ scheduleId: 4 });
      expect(seen.row).to.equal(ROW);
      expect(seen.members).to.have.length(1);
    });

    it(`should answer not_found when there is no such schedule ${TestTypes.EXTERNAL}`, async () => {
      schedules.q.first.resolves(null);
      const err = await dao.write(4, async () => 'never').catch((e: unknown) => e);
      expect(isScheduleError(err) && err.code).to.equal('not_found');
    });

    it(`should find the schedule by its token ${TestTypes.EXTERNAL}`, async () => {
      await dao.writeByToken('tok', async () => undefined);
      expect(schedules.where.firstCall.args[0]).to.deep.equal({ inviteToken: 'tok' });
      expect(schedules.q.forUpdate.calledOnce).to.equal(true);
    });

    it(`should stamp updatedAt on an update ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.update({ stintMin: 60 }));
      const data = schedules.q.update.firstCall.args[0] as { stintMin: number; updatedAt: Date };
      expect(data.stintMin).to.equal(60);
      expect(data.updatedAt).to.be.instanceOf(Date);
    });

    it(`should write one group with its entries, and nothing for none ${TestTypes.EXTERNAL}`, async () => {
      expect(await dao.write(4, (w) => w.log([]))).to.equal(null);
      expect(groups.create.called).to.equal(false);
      expect(changes.createAll.called).to.equal(false);
      const groupId = await dao.write(4, (w) =>
        w.log([
          {
            userId: 2,
            scope: 'setup',
            kind: 'status',
            target: null,
            before: 'draft',
            after: 'final',
          },
        ]),
      );
      expect(groupId).to.equal(31n);
      expect(groups.create.firstCall.args[0]).to.include({
        scheduleId: 4,
        userId: 2,
        scope: 'setup',
      });
      expect(changes.createAll.firstCall.args[0]).to.deep.equal([
        {
          scheduleId: 4,
          groupId: 31n,
          userId: 2,
          scope: 'setup',
          kind: 'status',
          target: null,
          before: 'draft',
          after: 'final',
        },
      ]);
    });

    it(`should take a group's scope from its widest entry, and its action from the meta ${TestTypes.EXTERNAL}`, async () => {
      const entry = (scope: 'plan' | 'setup') => ({
        userId: 1,
        scope,
        kind: 'position' as const,
        target: 'slot:1:driver',
        before: null,
        after: 2,
      });
      await dao.write(4, (w) =>
        w.log([entry('plan'), entry('setup')], { action: 'undo', revertsId: 7n }),
      );
      expect(groups.create.firstCall.args[0]).to.include({
        scope: 'setup',
        action: 'undo',
        revertsId: 7n,
        restoreToId: null,
      });
    });

    it(`should record which candidate a generated plan was ${TestTypes.EXTERNAL}`, async () => {
      const entry = {
        userId: 2,
        scope: 'plan' as const,
        kind: 'position' as const,
        target: 'slot:1:driver',
        before: null,
        after: 2,
      };
      await dao.write(4, (w) => w.log([entry], { action: 'generate', candidate: 'preferences' }));
      expect(groups.create.firstCall.args[0]).to.include({
        action: 'generate',
        candidate: 'preferences',
      });
    });

    it(`should add, remove and delete within the schedule ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, async (w) => {
        await w.addMember(2, '#fb923c');
        await w.removeMember(3);
        await w.remove();
      });
      expect(members.create.firstCall.args[0]).to.deep.equal({
        scheduleId: 4,
        userId: 2,
        colour: '#fb923c',
      });
      expect(members.where.lastCall.args[0]).to.deep.equal({ scheduleId: 4, userId: 3 });
      expect(members.q.delete.calledOnce).to.equal(true);
      expect(schedules.where.lastCall.args[0]).to.deep.equal({ id: 4 });
      expect(schedules.q.delete.calledOnce).to.equal(true);
    });
  });

  describe('positions and members within a write', () => {
    it(`should hand over the schedule's positions with the lock ${TestTypes.EXTERNAL}`, async () => {
      const seen = await dao.write(4, async (w) => w.positions);
      expect(positions.where.firstCall.args[0]).to.deep.equal({ scheduleId: 4 });
      expect(seen).to.have.length(1);
    });

    it(`should upsert a name on a position, keyed by slot and role ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.setPosition(7, 'driver', 2));
      const { create, update, conflictOn } = positions.upsert.firstCall.args[0] as {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
        conflictOn: unknown;
      };
      expect(create).to.include({ scheduleId: 4, slotNo: 7, role: 'driver', userId: 2 });
      expect(create.updatedAt).to.be.instanceOf(Date);
      expect(update).to.include({ userId: 2 });
      expect(conflictOn).to.deep.equal({ scheduleId: 4, slotNo: 7, role: 'driver' });
    });

    it(`should delete the row to clear a position ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.setPosition(7, 'spotter', null));
      expect(positions.where.lastCall.args[0]).to.deep.equal({
        scheduleId: 4,
        slotNo: 7,
        role: 'spotter',
      });
      expect(positions.q.delete.calledOnce).to.equal(true);
      expect(positions.upsert.called).to.equal(false);
    });

    it(`should clear a member's positions after a slot, keeping their driven ones ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.clearPositions({ userId: 3, afterSlot: 2 }));
      const asks = positions.q.where.args.map(([a]) => asked(a));
      expect(asks).to.deep.equal([{ userId: 3 }, { field: 'slotNo', op: 'gt', value: 2 }]);
      expect(positions.q.deleteAll.calledOnce).to.equal(true);
    });

    it(`should clear a member's positions, or those after a slot ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.clearPositions({ userId: 3 }));
      expect(positions.where.lastCall.args[0]).to.deep.equal({ scheduleId: 4 });
      expect(positions.q.where.lastCall.args[0]).to.deep.equal({ userId: 3 });
      await dao.write(4, (w) => w.clearPositions({ afterSlot: 25 }));
      expect(asked(positions.q.where.lastCall.args[0])).to.deep.equal({
        field: 'slotNo',
        op: 'gt',
        value: 25,
      });
      expect(positions.q.deleteAll.calledTwice).to.equal(true);
      expect(positions.q.delete.called).to.equal(false);
    });

    it(`should update a member's own settings and add a member with them ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, async (w) => {
        await w.updateMember(2, { alertLeadMin: 15 });
        await w.addMember(3, '#fb923c', { targetStints: 4 });
      });
      expect(members.where.lastCall.args[0]).to.deep.equal({ scheduleId: 4, userId: 2 });
      expect(members.q.update.firstCall.args[0]).to.deep.equal({ alertLeadMin: 15 });
      expect(members.create.firstCall.args[0]).to.deep.equal({
        targetStints: 4,
        scheduleId: 4,
        userId: 3,
        colour: '#fb923c',
      });
    });

    it(`should read a user's stored preferences, or null without the user ${TestTypes.EXTERNAL}`, async () => {
      users.q.first.resolves({ id: 3, preferences: { driving: { targetStints: 2 } } });
      expect(await dao.write(4, (w) => w.savedPreferences(3))).to.deep.equal({
        driving: { targetStints: 2 },
      });
      expect(users.where.lastCall.args[0]).to.deep.equal({ id: 3 });
      users.q.first.resolves(null);
      expect(await dao.write(4, (w) => w.savedPreferences(3))).to.equal(null);
    });
  });

  describe('undo reads and writes within a write', () => {
    it(`should read one of this schedule's groups with its entries, or null ${TestTypes.EXTERNAL}`, async () => {
      groups.q.first.resolves({ id: 5n, scheduleId: 4 });
      changes.q.all.resolves([{ id: 50n }]);
      const found = await dao.write(4, (w) => w.group(5n));
      expect(groups.where.firstCall.args[0]).to.deep.equal({ id: 5n, scheduleId: 4 });
      expect(changes.where.firstCall.args[0]).to.deep.equal({ groupId: 5n });
      expect(found?.entries).to.have.length(1);
      groups.q.first.resolves(null);
      expect(await dao.write(4, (w) => w.group(6n))).to.equal(null);
    });

    it(`should read the entries on some targets, and nothing for none ${TestTypes.EXTERNAL}`, async () => {
      expect(await dao.write(4, (w) => w.entriesOnTargets([]))).to.deep.equal([]);
      expect(changes.where.called).to.equal(false);
      await dao.write(4, (w) => w.entriesOnTargets(['slot:7:driver']));
      expect(changes.where.firstCall.args[0]).to.deep.equal({ scheduleId: 4 });
      expect(asked(changes.q.where.firstCall.args[0])).to.deep.equal({
        field: 'target',
        op: 'in',
        value: ['slot:7:driver'],
      });
    });

    it(`should mark a group undone ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.markUndone(5n, 9n));
      expect(groups.where.lastCall.args[0]).to.deep.equal({ id: 5n, scheduleId: 4 });
      expect(groups.q.update.firstCall.args[0]).to.deep.equal({ undoneById: 9n });
    });

    it(`should read the entries on some targets with their authors' names ${TestTypes.EXTERNAL}`, async () => {
      changes = collection({ all: [{ id: 50n, userId: 2 }] });
      users = collection({ all: [{ id: 2, displayName: 'Ben', chosenName: null }] });
      build();
      const { entries, names } = await dao.entriesOnTargets(4, ['slot:7:driver']);
      expect(entries).to.have.length(1);
      expect([...names]).to.deep.equal([[2, 'Ben']]);
    });
  });

  describe('pins (Docs/Specs/schedule-locks-pins.md §2)', () => {
    it(`should hand over the pinned slots with the lock, in order ${TestTypes.EXTERNAL}`, async () => {
      expect(await dao.write(4, async (w) => w.pins)).to.deep.equal([3, 9]);
      expect(pins.where.firstCall.args[0]).to.deep.equal({ scheduleId: 4 });
    });

    it(`should upsert a pin and delete it to unpin ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.setPin(5, true, 2));
      const { create, conflictOn } = pins.upsert.firstCall.args[0] as {
        create: Record<string, unknown>;
        conflictOn: unknown;
      };
      expect(create).to.include({ scheduleId: 4, slotNo: 5, userId: 2 });
      expect(conflictOn).to.deep.equal({ scheduleId: 4, slotNo: 5 });
      await dao.write(4, (w) => w.setPin(5, false, 2));
      expect(pins.where.lastCall.args[0]).to.deep.equal({ scheduleId: 4, slotNo: 5 });
      expect(pins.q.delete.calledOnce).to.equal(true);
    });

    it(`should read the position and pin entries after a group for a restore ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.planEntriesAfter(8n));
      const asks = changes.q.where.args.map(([a]) => asked(a));
      expect(asks).to.deep.include({ field: 'kind', op: 'in', value: ['position', 'pin'] });
      expect(asks).to.deep.include({ field: 'groupId', op: 'gt', value: 8n });
    });
  });

  describe('corrections (Docs/Specs/schedule-corrections.md)', () => {
    const KEY = { sessionKey: '9001:2', target: 'stint', targetKey: '7', field: 'driver' } as const;

    it(`should upsert a correction on its recorded value, so a new one replaces the old ${TestTypes.EXTERNAL}`, async () => {
      await dao.write(4, (w) => w.setCorrection({ ...KEY, value: 2, userId: 1 }));
      const { create, update, conflictOn } = corrections.upsert.firstCall.args[0] as {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
        conflictOn: unknown;
      };
      expect(create).to.include({ ...KEY, scheduleId: 4, value: 2, userId: 1 });
      expect(create.at).to.be.instanceOf(Date);
      expect(update).to.include({ value: 2, userId: 1 });
      expect(conflictOn).to.deep.equal({ ...KEY, scheduleId: 4 });
    });

    it(`should read and remove one correction of this schedule ${TestTypes.EXTERNAL}`, async () => {
      corrections.q.first.resolves({ value: 2 });
      expect(await dao.write(4, (w) => w.correction(KEY))).to.deep.equal({ value: 2 });
      expect(corrections.where.lastCall.args[0]).to.deep.equal({ ...KEY, scheduleId: 4 });
      await dao.write(4, (w) => w.removeCorrection(KEY));
      expect(corrections.where.lastCall.args[0]).to.deep.equal({ ...KEY, scheduleId: 4 });
      expect(corrections.q.delete.calledOnce).to.equal(true);
    });

    it(`should list a session's corrections oldest first, with who made them ${TestTypes.EXTERNAL}`, async () => {
      corrections.q.all.resolves([{ id: 1n, userId: 2 }]);
      users.q.all.resolves([{ id: 2, chosenName: null, displayName: 'Ben' }]);
      const { rows, names } = await dao.correctionsOf(4, '9001:2');
      expect(corrections.where.firstCall.args[0]).to.deep.equal({
        scheduleId: 4,
        sessionKey: '9001:2',
      });
      expect(asked(corrections.q.orderBy.firstCall.args[0][0])).to.deep.equal({
        field: 'id',
        dir: 'asc',
      });
      expect(rows).to.have.length(1);
      expect([...names]).to.deep.equal([[2, 'Ben']]);
    });
  });

  describe('#listFor', () => {
    it(`should ask nothing more when the user has joined no schedule ${TestTypes.EXTERNAL}`, async () => {
      members = collection({ all: [] });
      build();
      expect(await dao.listFor(7)).to.deep.equal([]);
      expect(schedules.where.called).to.equal(false);
    });

    it(`should bundle each schedule with its members, newest change and names ${TestTypes.EXTERNAL}`, async () => {
      const ben = {
        scheduleId: 4,
        userId: 2,
        colour: '#fb923c',
        joinedAt: at('2026-12-18T11:00:00Z'),
      };
      const tom = {
        scheduleId: 4,
        userId: 1,
        colour: '#60a5fa',
        joinedAt: at('2026-12-18T09:00:00Z'),
      };
      const last = { scheduleId: 4, id: 12n, userId: 2, at: at('2026-12-18T12:00:00Z') };
      members = collection({ all: [ben, tom] });
      schedules = collection({ all: [ROW] });
      groups = collection({ all: [last] });
      users = collection({
        all: [
          { id: 1, displayName: 'Tom', chosenName: null },
          { id: 2, displayName: 'Benjamin', chosenName: 'Ben' },
        ],
      });
      build();
      // The first read is the caller's own memberships; the second, every member of those schedules.
      members.q.all.onFirstCall().resolves([ben]);

      const [bundle] = await dao.listFor(2);

      expect(members.where.firstCall.args[0]).to.deep.equal({ userId: 2 });
      expect(asked(schedules.where.firstCall.args[0])).to.deep.equal({
        field: 'id',
        op: 'in',
        value: [4],
      });
      expect(asked(groups.where.firstCall.args[0])).to.deep.equal({
        field: 'scheduleId',
        op: 'in',
        value: [4],
      });
      expect((groups.q.orderBy.firstCall.args[0] as unknown[]).map(asked)).to.deep.equal([
        { field: 'scheduleId', dir: 'asc' },
        { field: 'id', dir: 'desc' },
      ]);
      expect(groups.q.distinctOn.firstCall.args).to.deep.equal(['scheduleId']);
      expect(asked(positions.where.firstCall.args[0])).to.deep.equal({
        field: 'scheduleId',
        op: 'in',
        value: [4],
      });
      expect(bundle.positions).to.have.length(1);
      expect(bundle.members.map((m) => m.userId)).to.deep.equal([1, 2]);
      expect(bundle.last).to.equal(last);
      expect([...bundle.names]).to.deep.equal([
        [1, 'Tom'],
        [2, 'Ben'],
      ]);
    });
  });

  describe('#groups', () => {
    it(`should page groups newest first, older than the cursor, with their entries ${TestTypes.EXTERNAL}`, async () => {
      groups = collection({ all: [{ id: 5n, userId: 2, undoneById: null }] });
      changes = collection({ all: [{ id: 50n, groupId: 5n }] });
      users = collection({ all: [{ id: 2, displayName: 'Ben', chosenName: null }] });
      build();
      const page = await dao.groups(4, { before: 9n, after: null }, 21);
      expect(groups.where.firstCall.args[0]).to.deep.equal({ scheduleId: 4 });
      expect(asked(groups.q.where.firstCall.args[0])).to.deep.equal({
        field: 'id',
        op: 'lt',
        value: 9n,
      });
      expect((groups.q.orderBy.firstCall.args[0] as unknown[]).map(asked)).to.deep.equal([
        { field: 'id', dir: 'desc' },
      ]);
      expect(groups.q.limit.firstCall.args).to.deep.equal([21]);
      expect(asked(changes.where.firstCall.args[0])).to.deep.equal({
        field: 'groupId',
        op: 'in',
        value: [5n],
      });
      expect(page.groups).to.have.length(1);
      expect(page.entries).to.have.length(1);
      expect([...page.names]).to.deep.equal([[2, 'Ben']]);
    });

    it(`should read only newer groups after a cursor, and the groups that undid them ${TestTypes.EXTERNAL}`, async () => {
      groups = collection({ all: [{ id: 5n, userId: null, undoneById: 8n }] });
      build();
      const page = await dao.groups(4, { before: null, after: 3n }, 51);
      expect(asked(groups.q.where.firstCall.args[0])).to.deep.equal({
        field: 'id',
        op: 'gt',
        value: 3n,
      });
      expect(asked(groups.where.secondCall.args[0])).to.deep.equal({
        field: 'id',
        op: 'in',
        value: [8n],
      });
      expect(page.undoers).to.have.length(1);
    });

    it(`should read nothing more for an empty page ${TestTypes.EXTERNAL}`, async () => {
      const page = await dao.groups(4, { before: null, after: null }, 51);
      expect(groups.q.where.called).to.equal(false);
      expect(changes.where.called).to.equal(false);
      expect(page.groups).to.deep.equal([]);
    });
  });
});
