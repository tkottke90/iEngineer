import { expect } from 'chai';
import { restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import type { ApplyPlanRequest, ReplanRequest } from '@iracing-engineer/types';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type {
  ScheduleBundle,
  ScheduleChangeGroupRow,
  ScheduleChangeRow,
  ScheduleMemberRow,
  SchedulePositionRow,
  ScheduleRow,
} from '../../dao/schedules.dao.js';
import { isScheduleError } from '../../errors/schedule-error.js';
import { SCHEDULE_COLOURS } from '../../utils/schedule-colours.utils.js';
import { ScheduleService } from './schedule-service.js';

const OWNER = 1;
const BEN = 2;
const STRANGER = 9;
const at = (iso: string) => new Date(iso);

const row = (over: Partial<ScheduleRow> = {}): ScheduleRow =>
  ({
    id: 4,
    ownerId: OWNER,
    name: 'Daytona 24',
    event: 'Daytona road course',
    status: 'draft',
    startsAt: at('2027-01-23T19:00:00Z'),
    durationMin: 1440,
    stintMin: 55,
    lapTimeMs: 105_000,
    maxStintsInRow: 3,
    minRestMin: null,
    minStints: null,
    offPlanMin: 10,
    repairThresholdS: 180,
    repairAlerts: true,
    inviteToken: 'tok',
    linkState: 'none',
    sessionBase: null,
    carIdx: null,
    linkedAt: null,
    raceEndedAt: null,
    planState: 'on',
    offPlanSince: null,
    lockedThrough: 0,
    slotPlan: null,
    createdAt: at('2026-12-18T09:00:00Z'),
    updatedAt: at('2026-12-18T09:00:00Z'),
    ...over,
  }) as ScheduleRow;

const member = (
  userId: number,
  colour: string,
  over: Partial<ScheduleMemberRow> = {},
): ScheduleMemberRow =>
  ({
    scheduleId: 4,
    userId,
    colour,
    joinedAt: at('2026-12-18T09:00:00Z'),
    availability: {},
    availabilitySetAt: null,
    preferredHours: [],
    timeZone: null,
    targetStints: null,
    preferencesSetAt: null,
    alertLeadMin: 10,
    fairShareOptOut: false,
    ...over,
  }) as ScheduleMemberRow;

const position = (slotNo: number, role: string, userId: number): SchedulePositionRow =>
  ({
    scheduleId: 4,
    slotNo,
    role,
    userId,
    updatedAt: at('2026-12-18T11:00:00Z'),
  }) as SchedulePositionRow;

const MEMBERS = [member(OWNER, SCHEDULE_COLOURS[0]), member(BEN, SCHEDULE_COLOURS[1])];

const bundle = (
  r: ScheduleRow = row(),
  members = MEMBERS,
  positions: SchedulePositionRow[] = [],
  pins: number[] = [],
): ScheduleBundle => ({
  row: r,
  members,
  positions,
  pins,
  last: {
    id: 7n,
    scheduleId: r.id,
    userId: OWNER,
    at: at('2026-12-18T10:00:00Z'),
  } as ScheduleChangeGroupRow,
  names: new Map([
    [OWNER, 'Tom'],
    [BEN, 'Ben'],
  ]),
});

const groupRow = (
  id: bigint,
  userId: number,
  over: Partial<ScheduleChangeGroupRow> = {},
): ScheduleChangeGroupRow =>
  ({
    id,
    scheduleId: 4,
    userId,
    at: at('2026-12-19T10:00:00Z'),
    scope: 'plan',
    action: 'edit',
    revertsId: null,
    restoreToId: null,
    undoneById: null,
    candidate: null,
    ...over,
  }) as ScheduleChangeGroupRow;

let entryId = 100n;
const logRow = (
  groupId: bigint,
  userId: number,
  over: Partial<ScheduleChangeRow> = {},
): ScheduleChangeRow =>
  ({
    id: entryId++,
    groupId,
    scheduleId: 4,
    userId,
    at: at('2026-12-19T10:00:00Z'),
    scope: 'plan',
    kind: 'position',
    target: 'slot:7:driver',
    before: null,
    after: userId,
    ...over,
  }) as ScheduleChangeRow;

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (err) {
    return isScheduleError(err) ? err.code : `not a ScheduleError: ${String(err)}`;
  }
}

describe('ScheduleService', () => {
  let w: {
    row: ScheduleRow;
    members: ScheduleMemberRow[];
    positions: SchedulePositionRow[];
    pins: number[];
    setPin: SinonStub;
    update: SinonStub;
    addMember: SinonStub;
    removeMember: SinonStub;
    updateMember: SinonStub;
    setPosition: SinonStub;
    clearPositions: SinonStub;
    currentPositions: SinonStub;
    savedPreferences: SinonStub;
    log: SinonStub;
    remove: SinonStub;
    group: SinonStub;
    entriesOnTargets: SinonStub;
    planEntriesAfter: SinonStub;
    lastGroupId: SinonStub;
    markUndone: SinonStub;
    namesOf: SinonStub;
    correction: SinonStub;
    stopCorrections: SinonStub;
    setCorrection: SinonStub;
    removeCorrection: SinonStub;
  };
  let dao: Record<
    | 'create'
    | 'write'
    | 'writeByToken'
    | 'detail'
    | 'listFor'
    | 'groups'
    | 'entriesOnTargets'
    | 'liveSchedulesOf',
    SinonStub
  >;
  let service: ScheduleService;
  let changed: SinonStub;
  let liveSessions: SinonStub;

  /** The locked schedule a write sees. */
  const locked = (
    r: ScheduleRow = row(),
    members = MEMBERS,
    positions: SchedulePositionRow[] = [],
    pins: number[] = [],
  ) => {
    w = {
      row: r,
      members,
      positions,
      pins,
      setPin: stub().resolves(),
      update: stub().resolves(),
      addMember: stub().resolves(),
      removeMember: stub().resolves(),
      updateMember: stub().resolves(),
      setPosition: stub().resolves(),
      clearPositions: stub().resolves(),
      currentPositions: stub().resolves(positions),
      savedPreferences: stub().resolves({}),
      log: stub().resolves(40n),
      remove: stub().resolves(),
      group: stub().resolves(null),
      entriesOnTargets: stub().resolves([]),
      planEntriesAfter: stub().resolves([]),
      lastGroupId: stub().resolves(7n),
      markUndone: stub().resolves(),
      correction: stub().resolves(null),
      stopCorrections: stub().resolves([]),
      setCorrection: stub().resolves(),
      removeCorrection: stub().resolves(),
      namesOf: stub().resolves(
        new Map([
          [OWNER, 'Tom'],
          [BEN, 'Ben'],
        ]),
      ),
    };
    dao.detail.resolves(bundle(r, members, positions, pins));
  };

  beforeEach(() => {
    dao = {
      create: stub().resolves(4),
      write: stub().callsFake(async (_id: number, fn: (x: typeof w) => unknown) => fn(w)),
      writeByToken: stub().callsFake(async (_t: string, fn: (x: typeof w) => unknown) => fn(w)),
      detail: stub(),
      listFor: stub().resolves([]),
      groups: stub(),
      entriesOnTargets: stub().resolves({ entries: [], names: new Map() }),
      liveSchedulesOf: stub().resolves([]),
    };
    locked();
    changed = stub();
    liveSessions = stub().resolves([
      { sessionBase: '9001', key: '9001:2', track: 'Daytona', type: 'Race', startedAt: null },
    ]);
    service = new ScheduleService(dao, () => 'new-token', changed, liveSessions);
  });

  afterEach(() => restore());

  describe('#create', () => {
    it(`should create an empty Draft owned by the caller, logged as created ${TestTypes.ORCHESTRATION}`, async () => {
      const detail = await service.create(OWNER);
      expect(dao.create.firstCall.args[0]).to.deep.equal({
        ownerId: OWNER,
        inviteToken: 'new-token',
        colour: SCHEDULE_COLOURS[0],
        fields: {},
        changes: [
          {
            userId: OWNER,
            scope: 'setup',
            kind: 'created',
            target: null,
            before: null,
            after: null,
          },
        ],
      });
      expect(detail.id).to.equal(4);
    });
  });

  describe('#get', () => {
    it(`should answer a member with the schedule and what they may do ${TestTypes.ORCHESTRATION}`, async () => {
      const detail = await service.get(4, BEN);
      expect(detail.invitePath).to.equal('/schedule/join/tok');
      expect(detail.you).to.equal(BEN);
      expect(detail.startsAt).to.equal('2027-01-23T19:00:00.000Z');
      expect(detail.members.map((m) => [m.name, m.owner])).to.deep.equal([
        ['Tom', true],
        ['Ben', false],
      ]);
      expect(detail.can.editSetup).to.equal(false);
      expect(detail.lastEdit).to.deep.equal({ by: 'Tom', at: '2026-12-18T10:00:00.000Z' });
    });

    it(`should answer not_found to a stranger and to a missing schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.get(4, STRANGER))).to.equal('not_found');
      dao.detail.resolves(null);
      expect(await codeOf(service.get(4, OWNER))).to.equal('not_found');
    });

    it(`should answer unavailable when the database is down ${TestTypes.ORCHESTRATION}`, async () => {
      dao.detail.rejects(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
      expect(await codeOf(service.get(4, OWNER))).to.equal('unavailable');
    });
  });

  describe('#patch', () => {
    it(`should write the changed fields and log one entry for each ${TestTypes.ORCHESTRATION}`, async () => {
      await service.patch(4, OWNER, { stintMin: 60, lapTimeMs: 104_000, event: 'Daytona 24' });
      expect(w.update.firstCall.args[0]).to.deep.equal({
        stintMin: 60,
        lapTimeMs: 104_000,
        event: 'Daytona 24',
      });
      const entries = w.log.firstCall.args[0] as { kind: string; target: string; scope: string }[];
      expect(entries.map((e) => [e.scope, e.kind, e.target])).to.deep.equal([
        ['setup', 'setting', 'event'],
        ['setup', 'setting', 'stintMin'],
        ['setup', 'setting', 'lapTimeMs'],
      ]);
    });

    it(`should clear and log the names on slots a shorter race removes ${TestTypes.ORCHESTRATION}`, async () => {
      // 1440 min of 55-min stints is 27 slots; 1375 min is 25.
      locked(row(), MEMBERS, [
        position(25, 'driver', OWNER),
        position(26, 'driver', BEN),
        position(27, 'spotter', OWNER),
      ]);
      await service.patch(4, OWNER, { durationMin: 1375 });
      expect(w.clearPositions.firstCall.args).to.deep.equal([{ afterSlot: 25 }]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: OWNER,
          scope: 'setup',
          kind: 'setting',
          target: 'durationMin',
          before: 1440,
          after: 1375,
        },
        {
          userId: OWNER,
          scope: 'plan',
          kind: 'position',
          target: 'slot:26:driver',
          before: BEN,
          after: null,
        },
        {
          userId: OWNER,
          scope: 'plan',
          kind: 'position',
          target: 'slot:27:spotter',
          before: OWNER,
          after: null,
        },
      ]);
    });

    it(`should clear nothing when no named slot goes ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(3, 'driver', OWNER)]);
      await service.patch(4, OWNER, { stintMin: 60 });
      expect(w.clearPositions.called).to.equal(false);
      expect(w.log.firstCall.args[0]).to.have.length(1);
    });

    it(`should write and log nothing for unchanged values ${TestTypes.ORCHESTRATION}`, async () => {
      await service.patch(4, OWNER, { stintMin: 55, maxStintsInRow: 3 });
      expect(w.update.called).to.equal(false);
      expect(w.log.called).to.equal(false);
    });

    it(`should refuse an invited driver, a stranger and a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.patch(4, BEN, { stintMin: 60 }))).to.equal('forbidden');
      expect(await codeOf(service.patch(4, STRANGER, { stintMin: 60 }))).to.equal('not_found');
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.patch(4, OWNER, { stintMin: 60 }))).to.equal('read_only');
      expect(w.update.called).to.equal(false);
    });

    it(`should check the locked row, not an earlier read ${TestTypes.ORCHESTRATION}`, async () => {
      dao.detail.resolves(bundle(row({ status: 'draft' })));
      w.row = row({ status: 'completed' });
      expect(await codeOf(service.patch(4, OWNER, { stintMin: 60 }))).to.equal('read_only');
    });
  });

  describe('#setStatus', () => {
    it(`should set the status and log the change ${TestTypes.ORCHESTRATION}`, async () => {
      await service.setStatus(4, OWNER, 'signup_open');
      expect(w.update.firstCall.args[0]).to.deep.equal({ status: 'signup_open' });
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: OWNER,
          scope: 'setup',
          kind: 'status',
          target: null,
          before: 'draft',
          after: 'signup_open',
        },
      ]);
    });

    it(`should do nothing when the status is already set ${TestTypes.ORCHESTRATION}`, async () => {
      await service.setStatus(4, OWNER, 'draft');
      expect(w.update.called).to.equal(false);
    });

    it(`should refuse once live, and for an invited driver ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.setStatus(4, BEN, 'final'))).to.equal('forbidden');
      locked(row({ status: 'live' }));
      expect(await codeOf(service.setStatus(4, OWNER, 'final'))).to.equal('invalid');
    });
  });

  describe('#removeMember', () => {
    it(`should remove an invited driver and log it ${TestTypes.ORCHESTRATION}`, async () => {
      await service.removeMember(4, OWNER, BEN);
      expect(w.removeMember.firstCall.args).to.deep.equal([BEN]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: OWNER,
          scope: 'setup',
          kind: 'member_removed',
          target: `user:${BEN}`,
          before: { colour: SCHEDULE_COLOURS[1] },
          after: null,
        },
      ]);
    });

    it(`should clear and log the removed driver's positions in the same write ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [
        position(3, 'spotter', BEN),
        position(1, 'driver', BEN),
        position(2, 'driver', OWNER),
      ]);
      await service.removeMember(4, OWNER, BEN);
      expect(w.clearPositions.firstCall.args).to.deep.equal([{ userId: BEN, afterSlot: 0 }]);
      const logged = w.log.firstCall.args[0] as { kind: string; target: string }[];
      expect(logged.map((c) => [c.kind, c.target])).to.deep.equal([
        ['position', 'slot:1:driver'],
        ['position', 'slot:3:spotter'],
        ['member_removed', `user:${BEN}`],
      ]);
    });

    it(`should refuse to remove the owner or someone not on the schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.removeMember(4, OWNER, OWNER))).to.equal('invalid');
      expect(await codeOf(service.removeMember(4, OWNER, STRANGER))).to.equal('not_found');
      expect(w.removeMember.called).to.equal(false);
    });
  });

  describe('#copy', () => {
    it(`should make a Draft owned by the caller with the settings, rules and thresholds ${TestTypes.ORCHESTRATION}`, async () => {
      dao.create.resolves(11);
      await service.copy(4, OWNER);
      const made = dao.create.firstCall.args[0] as {
        ownerId: number;
        inviteToken: string;
        fields: Record<string, unknown>;
        changes: { kind: string; after: unknown }[];
      };
      expect(made.ownerId).to.equal(OWNER);
      expect(made.inviteToken).to.equal('new-token');
      expect(made.fields).to.deep.equal({
        name: 'Daytona 24 (copy)',
        event: 'Daytona road course',
        startsAt: at('2027-01-23T19:00:00Z'),
        durationMin: 1440,
        stintMin: 55,
        lapTimeMs: 105_000,
        maxStintsInRow: 3,
        minRestMin: null,
        minStints: null,
        offPlanMin: 10,
        repairThresholdS: 180,
        repairAlerts: true,
      });
      expect(made.changes.map((c) => [c.kind, c.after])).to.deep.equal([
        ['created', null],
        ['copied', { fromId: 4 }],
      ]);
      expect(dao.detail.lastCall.args[0]).to.equal(11);
    });

    it(`should copy a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.copy(4, OWNER))).to.equal(null);
    });

    it(`should refuse an invited driver ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.copy(4, BEN))).to.equal('forbidden');
      expect(dao.create.called).to.equal(false);
    });
  });

  describe('#remove', () => {
    it(`should delete for the owner and refuse an invited driver ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.remove(4, BEN))).to.equal('forbidden');
      expect(w.remove.called).to.equal(false);
      await service.remove(4, OWNER);
      expect(w.remove.calledOnce).to.equal(true);
    });
  });

  describe('#join', () => {
    it(`should add a newcomer with the next free colour and log it ${TestTypes.ORCHESTRATION}`, async () => {
      const joined = await service.join('tok', STRANGER);
      expect(joined).to.deep.equal({ id: 4 });
      expect(w.addMember.firstCall.args).to.deep.equal([STRANGER, SCHEDULE_COLOURS[2], undefined]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: STRANGER,
          scope: 'setup',
          kind: 'member_joined',
          target: `user:${STRANGER}`,
          before: null,
          after: { colour: SCHEDULE_COLOURS[2] },
        },
      ]);
    });

    it(`should only answer the id to a member opening the link again ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await service.join('tok', BEN)).to.deep.equal({ id: 4 });
      expect(w.addMember.called).to.equal(false);
      expect(w.log.called).to.equal(false);
    });

    it(`should copy the newcomer's saved driving preferences onto their membership ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers(at('2026-12-19T12:00:00Z'));
      w.savedPreferences.resolves({
        driving: { preferredHours: [8, 9], timeZone: 'Europe/London', targetStints: 4 },
      });
      await service.join('tok', STRANGER);
      clock.restore();
      expect(w.savedPreferences.firstCall.args).to.deep.equal([STRANGER]);
      expect(w.addMember.firstCall.args[2]).to.deep.equal({
        preferredHours: [8, 9],
        timeZone: 'Europe/London',
        targetStints: 4,
        preferencesSetAt: at('2026-12-19T12:00:00Z'),
      });
    });

    it(`should take nobody new into a completed schedule, but let members in ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.join('tok', STRANGER))).to.equal('read_only');
      expect(await service.join('tok', BEN)).to.deep.equal({ id: 4 });
    });
  });

  describe('#changes', () => {
    const group = (id: bigint, over: Partial<ScheduleChangeGroupRow> = {}) =>
      ({
        id,
        scheduleId: 4,
        userId: OWNER,
        at: at('2026-12-18T10:00:00Z'),
        scope: 'setup',
        action: 'edit',
        revertsId: null,
        restoreToId: null,
        undoneById: null,
        ...over,
      }) as ScheduleChangeGroupRow;
    const entry = (groupId: bigint, target: string) =>
      ({
        id: groupId * 10n,
        groupId,
        scheduleId: 4,
        userId: OWNER,
        at: at('2026-12-18T10:00:00Z'),
        scope: 'setup',
        kind: 'setting',
        target,
        before: 55,
        after: 60,
      }) as ScheduleChangeRow;
    const page = (groups: ScheduleChangeGroupRow[], entries: ScheduleChangeRow[] = []) => ({
      groups,
      entries,
      undoers: [] as ScheduleChangeGroupRow[],
      names: new Map([[OWNER, 'Tom']]),
    });

    it(`should give a page of groups with their entries and the next cursor ${TestTypes.ORCHESTRATION}`, async () => {
      dao.groups.resolves(
        page([group(9n), group(8n), group(7n)], [entry(9n, 'stintMin'), entry(8n, 'name')]),
      );
      const result = await service.changes(4, BEN, { before: null, after: null }, 2);
      expect(dao.groups.firstCall.args).to.deep.equal([4, { before: null, after: null }, 3]);
      expect(result.groups.map((g) => [g.id, g.by, g.entries.map((e) => e.target)])).to.deep.equal([
        ['9', 'Tom', ['stintMin']],
        ['8', 'Tom', ['name']],
      ]);
      expect(result.groups[0]).to.include({ action: 'edit', reverts: null, undoneBy: null });
      expect(result.next).to.equal('8');
    });

    it(`should name the group that undid one ${TestTypes.ORCHESTRATION}`, async () => {
      dao.groups.resolves({
        ...page([group(5n, { undoneById: 6n })]),
        undoers: [group(6n, { userId: BEN, action: 'undo' })],
        names: new Map([
          [OWNER, 'Tom'],
          [BEN, 'Ben'],
        ]),
      });
      const [first] = (await service.changes(4, BEN, { before: null, after: null }, 5)).groups;
      expect(first.undoneBy).to.deep.equal({ groupId: '6', by: 'Ben' });
    });

    it(`should pass a cursor on, and give no cursor on the last page ${TestTypes.ORCHESTRATION}`, async () => {
      dao.groups.resolves(page([group(2n)]));
      expect((await service.changes(4, BEN, { before: 3n, after: null }, 2)).next).to.equal(null);
      expect(dao.groups.firstCall.args[1]).to.deep.equal({ before: 3n, after: null });
      await service.changes(4, BEN, { before: null, after: 1n }, 2);
      expect(dao.groups.secondCall.args[1]).to.deep.equal({ before: null, after: 1n });
    });

    it(`should say for the caller who may undo what, and who overwrote whom ${TestTypes.ORCHESTRATION}`, async () => {
      const tom = logRow(5n, OWNER, { before: null, after: OWNER });
      const ben = logRow(6n, BEN, { before: OWNER, after: BEN });
      dao.groups.resolves({
        groups: [groupRow(6n, BEN), groupRow(5n, OWNER)],
        entries: [tom, ben],
        undoers: [],
        names: new Map([
          [OWNER, 'Tom'],
          [BEN, 'Ben'],
        ]),
      });
      dao.entriesOnTargets.resolves({ entries: [tom, ben], names: new Map([[BEN, 'Ben']]) });
      const [newer, older] = (await service.changes(4, OWNER, { before: null, after: null }, 5))
        .groups;
      expect(newer.undo).to.deep.equal({ ok: true });
      expect(newer.overwrote).to.deep.equal([{ groupId: '5', userId: OWNER }]);
      expect(older.undo).to.deep.equal({
        ok: false,
        reason: "Ben changed slot 7's driver after this. Undo that first.",
      });
      expect(older.overwrittenBy).to.deep.equal([{ groupId: '6', by: 'Ben' }]);
      expect(dao.entriesOnTargets.firstCall.args).to.deep.equal([4, ['slot:7:driver']]);
    });

    it(`should hide the log from a stranger ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.changes(4, STRANGER, { before: null, after: null }, 2))).to.equal(
        'not_found',
      );
      expect(dao.groups.called).to.equal(false);
    });
  });

  describe('telling the live room', () => {
    it(`should tell it after a write commits, with the group the write logged ${TestTypes.ORCHESTRATION}`, async () => {
      await service.setPosition(4, BEN, 5, 'driver', BEN);
      expect(changed.args).to.deep.equal([[4, '40']]);
    });

    it(`should say nothing for a write that changed nothing, or failed ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(5, 'driver', BEN)]);
      await service.setPosition(4, BEN, 5, 'driver', BEN);
      expect(await codeOf(service.setPosition(4, BEN, 99, 'driver', BEN))).to.equal('invalid');
      w.log.rejects(new Error('connection reset'));
      await service.setPosition(4, BEN, 6, 'driver', BEN).catch(() => undefined);
      expect(changed.called).to.equal(false);
    });

    it(`should tell it of a join by token, and of a deletion with no group ${TestTypes.ORCHESTRATION}`, async () => {
      await service.join('tok', STRANGER);
      await service.remove(4, OWNER);
      expect(changed.args).to.deep.equal([
        [4, '40'],
        [4, null],
      ]);
    });
  });

  describe('#undo', () => {
    it(`should put a position back and log the undo as its own group ${TestTypes.ORCHESTRATION}`, async () => {
      const change = logRow(5n, BEN, { before: OWNER, after: BEN });
      locked(row(), MEMBERS, [position(7, 'driver', BEN)]);
      w.group.resolves({ group: groupRow(5n, BEN), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      await service.undo(4, OWNER, 5n);
      expect(w.entriesOnTargets.firstCall.args).to.deep.equal([['slot:7:driver']]);
      expect(w.setPosition.firstCall.args).to.deep.equal([7, 'driver', OWNER]);
      expect(w.log.firstCall.args).to.deep.equal([
        [
          {
            userId: OWNER,
            scope: 'plan',
            kind: 'position',
            target: 'slot:7:driver',
            before: BEN,
            after: OWNER,
          },
        ],
        { action: 'undo', revertsId: 5n },
      ]);
      expect(w.markUndone.firstCall.args).to.deep.equal([5n, 40n]);
    });

    it(`should refuse when a later change touched the same position, naming it ${TestTypes.ORCHESTRATION}`, async () => {
      const change = logRow(5n, OWNER);
      w.group.resolves({ group: groupRow(5n, OWNER), entries: [change] });
      w.entriesOnTargets.resolves([change, logRow(6n, BEN, { before: OWNER })]);
      const err = await service.undo(4, OWNER, 5n).catch((e: unknown) => e);
      expect(isScheduleError(err) && [err.code, err.message]).to.deep.equal([
        'conflict',
        "Ben changed slot 7's driver after this. Undo that first.",
      ]);
      expect(w.setPosition.called).to.equal(false);
      expect(w.log.called).to.equal(false);
    });

    it(`should bring back the names a shorter race cleared, in one group ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ durationMin: 1375 }));
      const shrink = [
        logRow(5n, OWNER, {
          scope: 'setup',
          kind: 'setting',
          target: 'durationMin',
          before: 1440,
          after: 1375,
        }),
        logRow(5n, OWNER, { target: 'slot:26:driver', before: BEN, after: null }),
        logRow(5n, OWNER, { target: 'slot:27:spotter', before: OWNER, after: null }),
      ];
      w.group.resolves({ group: groupRow(5n, OWNER, { scope: 'setup' }), entries: shrink });
      w.entriesOnTargets.resolves(shrink);
      await service.undo(4, OWNER, 5n);
      expect(w.update.firstCall.args[0]).to.include({ durationMin: 1440 });
      expect(w.setPosition.args).to.deep.equal([
        [27, 'spotter', OWNER],
        [26, 'driver', BEN],
      ]);
      const logged = w.log.firstCall.args[0] as { kind: string; target: string }[];
      expect(logged.map((c) => [c.kind, c.target])).to.deep.equal([
        ['setting', 'durationMin'],
        ['position', 'slot:27:spotter'],
        ['position', 'slot:26:driver'],
      ]);
    });

    it(`should clear the names on the slots an undone longer race removes ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(27, 'driver', BEN)]);
      const grow = logRow(5n, OWNER, {
        scope: 'setup',
        kind: 'setting',
        target: 'durationMin',
        before: 1375,
        after: 1440,
      });
      w.group.resolves({ group: groupRow(5n, OWNER, { scope: 'setup' }), entries: [grow] });
      w.entriesOnTargets.resolves([grow]);
      await service.undo(4, OWNER, 5n);
      expect(w.clearPositions.firstCall.args).to.deep.equal([{ afterSlot: 25 }]);
      const logged = w.log.firstCall.args[0] as { target: string; after: unknown }[];
      expect(logged.map((c) => [c.target, c.after])).to.deep.equal([
        ['durationMin', 1375],
        ['slot:27:driver', null],
      ]);
    });

    it(`should refuse to undo a status change once live ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'live' }));
      const status = logRow(5n, OWNER, {
        scope: 'setup',
        kind: 'status',
        target: null,
        before: 'draft',
        after: 'final',
      });
      w.group.resolves({ group: groupRow(5n, OWNER, { scope: 'setup' }), entries: [status] });
      expect(await codeOf(service.undo(4, OWNER, 5n))).to.equal('invalid');
      expect(w.update.called).to.equal(false);
    });

    it(`should let only a member undo their own settings ${TestTypes.ORCHESTRATION}`, async () => {
      const own = logRow(5n, BEN, {
        scope: 'member',
        kind: 'availability',
        target: `user:${BEN}`,
        before: {},
        after: { '2027-01-23T20:00:00.000Z': 'hard' },
      });
      w.group.resolves({ group: groupRow(5n, BEN, { scope: 'member' }), entries: [own] });
      w.entriesOnTargets.resolves([own]);
      expect(await codeOf(service.undo(4, OWNER, 5n))).to.equal('forbidden');
      await service.undo(4, BEN, 5n);
      expect(w.updateMember.firstCall.args).to.deep.equal([BEN, { availability: {} }]);
      expect((w.log.firstCall.args[0] as { scope: string }[])[0].scope).to.equal('member');
    });

    it(`should refuse a group from elsewhere, a stranger and a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.undo(4, OWNER, 5n))).to.equal('invalid');
      w.group.resolves({ group: groupRow(5n, OWNER), entries: [logRow(5n, OWNER)] });
      expect(await codeOf(service.undo(4, STRANGER, 5n))).to.equal('not_found');
      locked(row({ status: 'completed' }));
      w.group.resolves({ group: groupRow(5n, OWNER), entries: [logRow(5n, OWNER)] });
      expect(await codeOf(service.undo(4, OWNER, 5n))).to.equal('read_only');
    });
  });

  describe('#restore', () => {
    it(`should put the positions back to just after the point, as one group ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(1, 'driver', BEN)]);
      w.group.resolves({ group: groupRow(8n, OWNER), entries: [] });
      w.planEntriesAfter.resolves([
        logRow(9n, BEN, { target: 'slot:1:driver', before: OWNER, after: BEN }),
        logRow(9n, BEN, { target: 'slot:30:driver', before: BEN, after: null }),
      ]);
      await service.restore(4, BEN, 8n);
      expect(w.planEntriesAfter.firstCall.args).to.deep.equal([8n]);
      expect(w.setPosition.args).to.deep.equal([[1, 'driver', OWNER]]);
      expect(w.log.firstCall.args).to.deep.equal([
        [
          {
            userId: BEN,
            scope: 'plan',
            kind: 'position',
            target: 'slot:1:driver',
            before: BEN,
            after: OWNER,
          },
        ],
        { action: 'restore', restoreToId: 8n },
      ]);
    });

    it(`should refuse a point from elsewhere, a stranger and a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.restore(4, BEN, 8n))).to.equal('invalid');
      expect(await codeOf(service.restore(4, STRANGER, 8n))).to.equal('not_found');
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.restore(4, BEN, 8n))).to.equal('read_only');
    });
  });

  describe('the session link and race lifecycle', () => {
    const link = (before: object, after: object) => ({
      userId: OWNER,
      scope: 'setup',
      kind: 'link',
      target: 'session',
      before,
      after,
    });

    it(`should link to one of the owner's live sessions, logged ${TestTypes.ORCHESTRATION}`, async () => {
      await service.link(4, OWNER, { sessionBase: '9001' });
      expect(w.update.firstCall.args[0]).to.include({ linkState: 'linked', sessionBase: '9001' });
      expect(w.log.firstCall.args[0]).to.deep.equal([
        link({ state: 'none', sessionBase: null }, { state: 'linked', sessionBase: '9001' }),
      ]);
      expect(liveSessions.firstCall.args).to.deep.equal([OWNER]);
    });

    it(`should refuse a session that is not the owner's, and a second link (L4) ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.link(4, OWNER, { sessionBase: '777' }))).to.equal('invalid');
      locked(row({ linkState: 'linked', sessionBase: '9001' }));
      expect(await codeOf(service.link(4, OWNER, { next: true }))).to.equal('conflict');
      expect(await codeOf(service.link(4, BEN, { next: true }))).to.equal('forbidden');
    });

    it(`should arm for race day, but only with a start time and duration ${TestTypes.ORCHESTRATION}`, async () => {
      await service.link(4, OWNER, { next: true });
      expect(w.update.firstCall.args[0]).to.deep.equal({ linkState: 'armed' });
      locked(row({ startsAt: null }));
      expect(await codeOf(service.link(4, OWNER, { next: true }))).to.equal('invalid');
    });

    it(`should unlink before the race, but not while live ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ linkState: 'linked', sessionBase: '9001', carIdx: 12 }));
      await service.unlink(4, OWNER);
      expect(w.update.firstCall.args[0]).to.deep.equal({
        linkState: 'none',
        sessionBase: null,
        carIdx: null,
        linkedAt: null,
      });
      locked(row({ status: 'live', linkState: 'linked', sessionBase: '9001' }));
      expect(await codeOf(service.unlink(4, OWNER))).to.equal('invalid');
    });

    it(`should bind only an armed link, as the owner, and store the car once ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ linkState: 'armed' }));
      expect(await service.bindLink(4, '9001')).to.equal(true);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        link({ state: 'armed', sessionBase: null }, { state: 'linked', sessionBase: '9001' }),
      ]);
      locked(row({ linkState: 'none' }));
      expect(await service.bindLink(4, '9001')).to.equal(false);
      locked(row({ linkState: 'linked', sessionBase: '9001' }));
      expect(await service.setLinkCar(4, '9001', 12)).to.equal(true);
      expect(w.update.firstCall.args[0]).to.deep.equal({ carIdx: 12 });
      expect(await service.setLinkCar(4, '777', 12)).to.equal(false);
    });

    it(`should go live only once linked (L5) ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.goLive(4, OWNER))).to.equal('invalid');
      locked(row({ status: 'final', linkState: 'linked', sessionBase: '9001' }));
      await service.goLive(4, OWNER);
      expect(w.update.firstCall.args[0]).to.deep.equal({ status: 'live' });
      expect(w.log.firstCall.args[0][0]).to.include({
        kind: 'status',
        before: 'final',
        after: 'live',
      });
    });

    it(`should end the race only with the schedule's name typed (L6) ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'live', linkState: 'linked', sessionBase: '9001' }));
      expect(await codeOf(service.endRace(4, OWNER, 'Daytona'))).to.equal('invalid');
      await service.endRace(4, OWNER, ' Daytona 24 ');
      expect(w.update.firstCall.args[0]).to.include({ status: 'completed' });
      expect(w.update.firstCall.args[0].raceEndedAt).to.be.instanceOf(Date);
      locked(row({ status: 'draft' }));
      expect(await codeOf(service.endRace(4, OWNER, 'Daytona 24'))).to.equal('invalid');
    });

    it(`should list the owner's live sessions to link to, for the owner only ${TestTypes.ORCHESTRATION}`, async () => {
      dao.detail.resolves(bundle(row(), MEMBERS, []));
      expect(await service.linkSessions(4, OWNER)).to.have.length(1);
      expect(await codeOf(service.linkSessions(4, BEN))).to.equal('forbidden');
    });
  });

  describe('#applyPlan', () => {
    const plan = (over: Partial<ApplyPlanRequest> = {}): ApplyPlanRequest => ({
      mode: 'fill',
      candidate: 'even',
      basedOn: '7',
      positions: [
        { slotNo: 1, role: 'driver', userId: OWNER },
        { slotNo: 1, role: 'spotter', userId: BEN },
      ],
      ...over,
    });

    it(`should fill the open positions as one generate group ${TestTypes.ORCHESTRATION}`, async () => {
      await service.applyPlan(4, BEN, plan());
      expect(w.setPosition.args).to.deep.equal([
        [1, 'driver', OWNER],
        [1, 'spotter', BEN],
      ]);
      expect(w.log.firstCall.args).to.deep.equal([
        [
          {
            userId: BEN,
            scope: 'plan',
            kind: 'position',
            target: 'slot:1:driver',
            before: null,
            after: OWNER,
          },
          {
            userId: BEN,
            scope: 'plan',
            kind: 'position',
            target: 'slot:1:spotter',
            before: null,
            after: BEN,
          },
        ],
        { action: 'generate', candidate: 'even' },
      ]);
      expect(changed.args).to.deep.equal([[4, '40']]);
    });

    it(`should skip positions the plan leaves as they are ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(1, 'driver', OWNER)]);
      await service.applyPlan(4, BEN, plan());
      expect(w.setPosition.args).to.deep.equal([[1, 'spotter', BEN]]);
      expect(w.log.firstCall.args[0]).to.have.length(1);
    });

    it(`should refuse candidates made from an older plan ${TestTypes.ORCHESTRATION}`, async () => {
      w.lastGroupId.resolves(8n);
      expect(await codeOf(service.applyPlan(4, BEN, plan()))).to.equal('conflict');
      expect(w.setPosition.called).to.equal(false);
    });

    it(`should never let filling replace a name (G10) ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(1, 'driver', BEN)]);
      expect(await codeOf(service.applyPlan(4, BEN, plan()))).to.equal('conflict');
    });

    it(`should let the owner's regenerate replace names (G9) ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(1, 'driver', BEN)]);
      await service.applyPlan(4, OWNER, plan({ mode: 'regenerate', candidate: 'warnings' }));
      expect(w.log.firstCall.args[0][0]).to.deep.include({ before: BEN, after: OWNER });
      expect(w.log.firstCall.args[1]).to.deep.equal({ action: 'generate', candidate: 'warnings' });
    });

    it(`should refuse a plan that does not fit the schedule ${TestTypes.ORCHESTRATION}`, async () => {
      const beyond = { slotNo: 999, role: 'driver' as const, userId: OWNER };
      expect(await codeOf(service.applyPlan(4, BEN, plan({ positions: [beyond] })))).to.equal(
        'invalid',
      );
      const outsider = { slotNo: 1, role: 'driver' as const, userId: STRANGER };
      expect(await codeOf(service.applyPlan(4, BEN, plan({ positions: [outsider] })))).to.equal(
        'invalid',
      );
      const twice = { slotNo: 1, role: 'driver' as const, userId: BEN };
      expect(await codeOf(service.applyPlan(4, BEN, plan({ positions: [twice, twice] })))).to.equal(
        'invalid',
      );
    });

    it(`should keep regenerate for the owner, and stop both once live (G11, G12) ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.applyPlan(4, BEN, plan({ mode: 'regenerate' })))).to.equal(
        'forbidden',
      );
      expect(await codeOf(service.applyPlan(4, STRANGER, plan()))).to.equal('not_found');
      locked(row({ status: 'live' }));
      expect(await codeOf(service.applyPlan(4, BEN, plan()))).to.equal('invalid');
      expect(await codeOf(service.applyPlan(4, OWNER, plan({ mode: 'regenerate' })))).to.equal(
        'invalid',
      );
    });

    it(`should undo an applied plan like any change to positions ${TestTypes.ORCHESTRATION}`, async () => {
      const change = logRow(5n, BEN, { before: null, after: OWNER });
      locked(row(), MEMBERS, [position(7, 'driver', OWNER)]);
      w.group.resolves({
        group: groupRow(5n, BEN, { action: 'generate', candidate: 'even' }),
        entries: [change],
      });
      w.entriesOnTargets.resolves([change]);
      await service.undo(4, BEN, 5n);
      expect(w.setPosition.firstCall.args).to.deep.equal([7, 'driver', null]);
    });
  });

  describe('#setPosition', () => {
    it(`should let any member put anyone on the roster on any position, logged ${TestTypes.ORCHESTRATION}`, async () => {
      w.currentPositions.resolves([position(5, 'driver', OWNER)]);
      const answer = await service.setPosition(4, BEN, 5, 'driver', OWNER);
      expect(w.setPosition.firstCall.args).to.deep.equal([5, 'driver', OWNER]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: BEN,
          scope: 'plan',
          kind: 'position',
          target: 'slot:5:driver',
          before: null,
          after: OWNER,
        },
      ]);
      expect(answer).to.deep.equal({
        positions: [{ slotNo: 5, role: 'driver', userId: OWNER }],
        replaced: null,
      });
    });

    it(`should name the member a replacement took off the position ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(5, 'spotter', OWNER)]);
      const answer = await service.setPosition(4, BEN, 5, 'spotter', BEN);
      expect(answer.replaced).to.equal(OWNER);
    });

    it(`should clear a position without naming anyone replaced ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(5, 'driver', OWNER)]);
      w.currentPositions.resolves([]);
      const answer = await service.setPosition(4, BEN, 5, 'driver', null);
      expect(w.setPosition.firstCall.args).to.deep.equal([5, 'driver', null]);
      expect((w.log.firstCall.args[0] as { after: unknown }[])[0].after).to.equal(null);
      expect(answer).to.deep.equal({ positions: [], replaced: null });
    });

    it(`should write and log nothing when the position already holds that name ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [position(5, 'driver', OWNER)]);
      const answer = await service.setPosition(4, BEN, 5, 'driver', OWNER);
      expect(w.setPosition.called).to.equal(false);
      expect(w.log.called).to.equal(false);
      expect(answer.replaced).to.equal(null);
    });

    it(`should refuse a slot outside the plan and someone not on the roster ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.setPosition(4, BEN, 28, 'driver', BEN))).to.equal('invalid');
      expect(await codeOf(service.setPosition(4, BEN, 1, 'driver', STRANGER))).to.equal('invalid');
      locked(row({ stintMin: null }));
      expect(await codeOf(service.setPosition(4, BEN, 1, 'driver', BEN))).to.equal('invalid');
      expect(w.setPosition.called).to.equal(false);
    });

    it(`should refuse a stranger and a completed schedule, and allow a live one ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.setPosition(4, STRANGER, 1, 'driver', BEN))).to.equal(
        'not_found',
      );
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.setPosition(4, BEN, 1, 'driver', BEN))).to.equal('read_only');
      locked(row({ status: 'live' }));
      expect(await codeOf(service.setPosition(4, BEN, 1, 'driver', BEN))).to.equal(null);
    });
  });

  describe('#correct', () => {
    const DRIVER = { target: 'stint', key: '7', field: 'driver' } as const;
    const KEY = { sessionKey: '9001:2', target: 'stint', targetKey: '7', field: 'driver' };

    it(`should let any member correct a value, logged as one correction group ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'live' }));
      await service.correct(4, BEN, '9001:2', DRIVER, OWNER);
      expect(w.correction.firstCall.args).to.deep.equal([KEY]);
      expect(w.setCorrection.firstCall.args).to.deep.equal([{ ...KEY, value: OWNER, userId: BEN }]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: BEN,
          scope: 'plan',
          kind: 'correction',
          target: 'stint:7:driver',
          before: null,
          after: OWNER,
        },
      ]);
      expect(changed.calledOnceWith(4, '40')).to.equal(true);
    });

    it(`should log the value it replaced, and remove the correction for null ${TestTypes.ORCHESTRATION}`, async () => {
      w.correction.resolves({ value: BEN });
      await service.correct(4, OWNER, '9001:2', DRIVER, null);
      expect(w.removeCorrection.firstCall.args).to.deep.equal([KEY]);
      expect(w.setCorrection.called).to.equal(false);
      expect((w.log.firstCall.args[0] as { before: unknown; after: unknown }[])[0]).to.include({
        before: BEN,
        after: null,
      });
    });

    it(`should take only the first answer to a repair question ${TestTypes.ORCHESTRATION}`, async () => {
      const entry = '2027-01-02T12:00:00.000Z';
      w.stopCorrections.resolves([
        { field: 'repair', targetKey: entry, userId: BEN, at: new Date(), value: true },
      ]);
      w.namesOf.resolves(new Map([[BEN, 'Ben']]));

      const answer = service.correct(
        4,
        BEN,
        '9001:2',
        { target: 'stop', key: '2027-01-02T12:00:03.000Z', field: 'repair' },
        false,
        { onlyUnanswered: true },
      );

      expect(await answer.catch((e: Error) => e.message)).to.equal('Already marked by Ben.');
      expect(w.setCorrection.called).to.equal(false);
    });

    it(`should remove every row of a stop named by two entry times ${TestTypes.ORCHESTRATION}`, async () => {
      const row = (targetKey: string, at: number) => ({
        field: 'repair',
        targetKey,
        userId: BEN,
        at: new Date(at),
        value: false,
      });
      w.stopCorrections.resolves([
        row('2027-01-02T12:00:00.000Z', 1),
        row('2027-01-02T12:00:03.000Z', 2),
      ]);
      w.correction.resolves({ value: false });

      await service.correct(
        4,
        BEN,
        '9001:2',
        { target: 'stop', key: '2027-01-02T12:00:03.000Z', field: 'repair' },
        null,
      );

      expect(w.removeCorrection.callCount).to.equal(2);
    });

    it(`should write and log nothing when the value is already set ${TestTypes.ORCHESTRATION}`, async () => {
      w.correction.resolves({ value: 'repair' });
      await service.correct(
        4,
        BEN,
        '9001:2',
        { target: 'stop', key: 'x', field: 'kind' },
        'repair',
      );
      w.correction.resolves(null);
      await service.correct(4, BEN, '9001:2', { target: 'stop', key: 'y', field: 'repair' }, null);
      expect(w.setCorrection.called || w.removeCorrection.called).to.equal(false);
      expect(w.log.called).to.equal(false);
    });

    it(`should refuse a field on the wrong target, a stranger's id and a slot outside the plan ${TestTypes.ORCHESTRATION}`, async () => {
      const code = (c: Parameters<ScheduleService['correct']>[3], value: unknown) =>
        codeOf(service.correct(4, BEN, '9001:2', c, value));
      expect(await code({ target: 'stop', key: '7', field: 'driver' }, BEN)).to.equal('invalid');
      expect(await code(DRIVER, STRANGER)).to.equal('invalid');
      expect(await code({ target: 'period', key: '7', field: 'spotter' }, STRANGER)).to.equal(
        'invalid',
      );
      expect(await code({ target: 'stint', key: '7', field: 'slot' }, 28)).to.equal('invalid');
      expect(await code({ target: 'stint', key: '7', field: 'slot' }, 3)).to.equal(null);
      expect(w.setCorrection.calledOnce).to.equal(true);
    });

    it(`should refuse a stranger and a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.correct(4, STRANGER, '9001:2', DRIVER, BEN))).to.equal(
        'not_found',
      );
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.correct(4, BEN, '9001:2', DRIVER, BEN))).to.equal('read_only');
      expect(w.setCorrection.called).to.equal(false);
    });

    it(`should never undo a correction group ${TestTypes.ORCHESTRATION}`, async () => {
      const change = logRow(5n, BEN, {
        kind: 'correction',
        target: 'stint:7:driver',
        before: null,
        after: OWNER,
      });
      w.group.resolves({ group: groupRow(5n, BEN), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      expect(await codeOf(service.undo(4, BEN, 5n))).to.not.equal(null);
      expect(w.removeCorrection.called || w.setCorrection.called || w.log.called).to.equal(false);
    });
  });

  describe('#setFairShareOptOut (Docs/Specs/schedule-forecast.md §2)', () => {
    it(`should let any member opt a driver out, logged as a plan entry ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'live' }));
      await service.setFairShareOptOut(4, BEN, OWNER, true);
      expect(w.updateMember.firstCall.args).to.deep.equal([OWNER, { fairShareOptOut: true }]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: BEN,
          scope: 'plan',
          kind: 'fair_share',
          target: `fair_share:${OWNER}`,
          before: false,
          after: true,
        },
      ]);
    });

    it(`should write nothing when nothing changes ${TestTypes.ORCHESTRATION}`, async () => {
      await service.setFairShareOptOut(4, BEN, OWNER, false);
      expect(w.updateMember.called || w.log.called).to.equal(false);
    });

    it(`should refuse someone not on the roster, a stranger and a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.setFairShareOptOut(4, BEN, STRANGER, true))).to.equal('invalid');
      expect(await codeOf(service.setFairShareOptOut(4, STRANGER, BEN, true))).to.equal(
        'not_found',
      );
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.setFairShareOptOut(4, BEN, BEN, true))).to.equal('read_only');
      expect(w.updateMember.called).to.equal(false);
    });

    it(`should undo an opt-out, logging the undo in the plan scope ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), [member(OWNER, SCHEDULE_COLOURS[0], { fairShareOptOut: true }), MEMBERS[1]!]);
      const change = logRow(5n, BEN, {
        kind: 'fair_share',
        target: `fair_share:${OWNER}`,
        before: false,
        after: true,
      });
      w.group.resolves({ group: groupRow(5n, BEN), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      await service.undo(4, BEN, 5n);
      expect(w.updateMember.firstCall.args).to.deep.equal([OWNER, { fairShareOptOut: false }]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: BEN,
          scope: 'plan',
          kind: 'fair_share',
          target: `fair_share:${OWNER}`,
          before: true,
          after: false,
        },
      ]);
    });
  });

  describe('#setPlanState (Docs/Specs/schedule-off-plan.md §3)', () => {
    it(`should store and log the system's transition, with no user ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'live' }));
      const t = await service.setPlanState(4, 'off');
      expect(t).to.deep.include({ from: 'on', to: 'off' });
      const fields = w.update.firstCall.args[0] as { planState: string; offPlanSince: Date };
      expect(fields.planState).to.equal('off');
      expect(fields.offPlanSince).to.be.instanceOf(Date);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: null,
          scope: 'plan',
          kind: 'plan_state',
          target: 'plan_state',
          before: 'on',
          after: 'off',
        },
      ]);
      expect(changed.calledOnceWith(4, '40')).to.equal(true);
    });

    it(`should clear since on the way back, and do nothing when the state stands ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'live', planState: 'off', offPlanSince: at('2027-01-23T15:03:00Z') }));
      await service.setPlanState(4, 'on');
      expect(w.update.firstCall.args[0]).to.deep.equal({ planState: 'on', offPlanSince: null });
      locked(row({ status: 'live', planState: 'off' }));
      expect(await service.setPlanState(4, 'off')).to.equal(null);
      expect(w.update.called || w.log.called).to.equal(false);
    });

    it(`should never undo a plan state entry ${TestTypes.ORCHESTRATION}`, async () => {
      const change = logRow(5n, OWNER, {
        userId: null,
        kind: 'plan_state',
        target: 'plan_state',
        before: 'on',
        after: 'off',
      });
      w.group.resolves({ group: groupRow(5n, OWNER, { userId: null }), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      expect(await codeOf(service.undo(4, OWNER, 5n))).to.not.equal(null);
      expect(w.update.called).to.equal(false);
    });
  });

  describe("a re-timed plan's own slots (Docs/Specs/schedule-replan.md §1)", () => {
    // Six 60 min stints re-timed into seven: slot 7 was added at the end.
    const slotPlan = [
      ...[1, 2, 3, 4, 5, 6].map((n) => ({ n, startMin: (n - 1) * 50, endMin: n * 50 })),
      { n: 7, startMin: 300, endMin: 360 },
    ];

    it(`should keep an added slot's names when another setting changes ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ durationMin: 360, stintMin: 60, slotPlan }), MEMBERS, [
        position(7, 'driver', BEN),
      ]);
      await service.patch(4, OWNER, { lapTimeMs: 99_000 });
      expect(w.clearPositions.called).to.equal(false);
    });

    it(`should take a position on a slot only the re-timed plan has ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ durationMin: 360, stintMin: 60, slotPlan }));
      expect(await codeOf(service.setPosition(4, BEN, 7, 'driver', BEN))).to.equal(null);
      expect(await codeOf(service.setPosition(4, BEN, 8, 'driver', BEN))).to.equal('invalid');
    });
  });

  describe('#replan (Docs/Specs/schedule-replan.md §3)', () => {
    // Four 60 min slots; slot 2 is under way and runs 30 min late, then a 30 min slot 4 closes the race.
    const SLOTS = [
      { n: 1, startMin: 0, endMin: 60 },
      { n: 2, startMin: 60, endMin: 150 },
      { n: 3, startMin: 150, endMin: 210 },
      { n: 4, startMin: 210, endMin: 240 },
    ];
    const live = (over: Partial<ScheduleRow> = {}, positions: SchedulePositionRow[] = []) =>
      locked(
        row({ status: 'live', durationMin: 240, stintMin: 60, lockedThrough: 2, ...over }),
        MEMBERS,
        positions,
      );
    const body = (over: Partial<ReplanRequest> = {}): ReplanRequest => ({
      suggestion: 'keep',
      basedOn: '7',
      slots: SLOTS,
      positions: [],
      ...over,
    });

    it(`should store the new slots and log one replan group ${TestTypes.ORCHESTRATION}`, async () => {
      live();
      await service.replan(
        4,
        BEN,
        body({ positions: [{ slotNo: 3, role: 'driver', userId: BEN }] }),
      );
      expect(w.update.firstCall.args).to.deep.equal([{ slotPlan: SLOTS }]);
      expect(w.setPosition.firstCall.args).to.deep.equal([3, 'driver', BEN]);
      const [entries, meta] = w.log.firstCall.args as [
        { kind: string; before: unknown }[],
        unknown,
      ];
      expect(entries.map((e) => e.kind)).to.deep.equal(['slot_plan', 'position']);
      expect(entries[0]!.before).to.equal(null);
      expect(meta).to.deep.equal({ action: 'replan', candidate: 'keep' });
    });

    it(`should clear the names on slots the new plan drops ${TestTypes.ORCHESTRATION}`, async () => {
      live({}, [position(4, 'driver', BEN)]);
      await service.replan(
        4,
        BEN,
        body({ slots: SLOTS.slice(0, 3).map((s, i) => (i === 2 ? { ...s, endMin: 240 } : s)) }),
      );
      expect(w.clearPositions.firstCall.args).to.deep.equal([{ afterSlot: 3 }]);
      const entries = w.log.firstCall.args[0] as { target: string; after: unknown }[];
      expect(entries[1]).to.include({ target: 'slot:4:driver', after: null });
    });

    it(`should refuse a schedule not Live, and a plan changed since ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'final' }));
      expect(await codeOf(service.replan(4, BEN, body()))).to.equal('invalid');
      live();
      expect(await codeOf(service.replan(4, BEN, body({ basedOn: '6' })))).to.equal('conflict');
      expect(w.update.called).to.equal(false);
    });

    it(`should refuse slots that move what was driven, and positions it may not touch ${TestTypes.ORCHESTRATION}`, async () => {
      live();
      const moved = SLOTS.map((s) => (s.n === 1 ? { ...s, endMin: 50 } : s));
      expect(await codeOf(service.replan(4, BEN, body({ slots: moved })))).to.equal('invalid');
      const driven = [{ slotNo: 2, role: 'spotter' as const, userId: BEN }];
      expect(await codeOf(service.replan(4, BEN, body({ positions: driven })))).to.equal('invalid');
      locked(
        row({ status: 'live', durationMin: 240, stintMin: 60, lockedThrough: 2 }),
        MEMBERS,
        [],
        [3],
      );
      const pinned = [{ slotNo: 3, role: 'driver' as const, userId: BEN }];
      expect(await codeOf(service.replan(4, BEN, body({ positions: pinned })))).to.equal('invalid');
      const stranger = [{ slotNo: 4, role: 'driver' as const, userId: STRANGER }];
      expect(await codeOf(service.replan(4, BEN, body({ positions: stranger })))).to.equal(
        'invalid',
      );
      expect(w.update.called).to.equal(false);
    });

    it(`should undo a replan, putting the old slots back ${TestTypes.ORCHESTRATION}`, async () => {
      live({ slotPlan: SLOTS });
      const change = logRow(5n, BEN, {
        kind: 'slot_plan',
        target: 'slot_plan',
        before: null,
        after: SLOTS,
      });
      w.group.resolves({ group: groupRow(5n, BEN, { action: 'replan' }), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      await service.undo(4, BEN, 5n);
      expect(w.update.firstCall.args).to.deep.equal([{ slotPlan: null }]);
      const entries = w.log.firstCall.args[0] as { kind: string; after: unknown }[];
      expect(entries[0]).to.include({ kind: 'slot_plan', after: null });
    });

    it(`should refuse to undo a replan once its slots have been driven ${TestTypes.ORCHESTRATION}`, async () => {
      // Slot 3 has started since: the old plan had slot 2 end at 120, the re-timed one at 150.
      live({ slotPlan: SLOTS, lockedThrough: 3 });
      const change = logRow(5n, BEN, {
        kind: 'slot_plan',
        target: 'slot_plan',
        before: null,
        after: SLOTS,
      });
      w.group.resolves({ group: groupRow(5n, BEN, { action: 'replan' }), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      expect(await codeOf(service.undo(4, BEN, 5n))).to.equal('conflict');
      expect(w.update.called).to.equal(false);
    });
  });

  describe('locked slots (Docs/Specs/schedule-locks-pins.md §1)', () => {
    const live = () =>
      locked(row({ status: 'live', lockedThrough: 3 }), MEMBERS, [
        position(2, 'driver', OWNER),
        position(5, 'driver', OWNER),
      ]);

    it(`should store the highest started slot only when it changes ${TestTypes.ORCHESTRATION}`, async () => {
      live();
      expect(await service.setLockedThrough(4, 3)).to.equal(false);
      expect(w.update.called).to.equal(false);
      expect(await service.setLockedThrough(4, 4)).to.equal(true);
      expect(w.update.firstCall.args).to.deep.equal([{ lockedThrough: 4 }]);
      expect(w.log.called).to.equal(false);
    });

    it(`should refuse a position on a driven slot ${TestTypes.ORCHESTRATION}`, async () => {
      live();
      expect(await codeOf(service.setPosition(4, BEN, 3, 'spotter', BEN))).to.equal('conflict');
      expect(await codeOf(service.setPosition(4, BEN, 4, 'spotter', BEN))).to.equal(null);
    });

    it(`should refuse to undo a change on a driven slot ${TestTypes.ORCHESTRATION}`, async () => {
      live();
      const change = logRow(5n, BEN, { target: 'slot:2:driver', before: BEN, after: OWNER });
      w.group.resolves({ group: groupRow(5n, BEN), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      const err = await service.undo(4, BEN, 5n).catch((e: unknown) => e);
      expect(isScheduleError(err) && err.message).to.equal('Slot 2 has already been driven');
    });

    it(`should leave driven slots alone on restore ${TestTypes.ORCHESTRATION}`, async () => {
      live();
      w.group.resolves({ group: groupRow(3n, OWNER), entries: [] });
      w.planEntriesAfter.resolves([
        logRow(6n, OWNER, { target: 'slot:2:driver', before: BEN, after: OWNER }),
        logRow(6n, OWNER, { target: 'slot:5:driver', before: BEN, after: OWNER }),
      ]);
      await service.restore(4, BEN, 3n);
      expect(w.setPosition.args).to.deep.equal([[5, 'driver', BEN]]);
    });

    it(`should refuse to move the start or the slots once one is driven ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ lockedThrough: 1 }));
      expect(await codeOf(service.patch(4, OWNER, { stintMin: 50 }))).to.equal('invalid');
      expect(await codeOf(service.patch(4, OWNER, { durationMin: 600 }))).to.equal('invalid');
      expect(await codeOf(service.patch(4, OWNER, { lapTimeMs: 100_000 }))).to.equal(null);
    });

    it(`should keep a removed member's driven slots as the record ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ lockedThrough: 3 }), MEMBERS, [
        position(2, 'driver', BEN),
        position(5, 'driver', BEN),
      ]);
      await service.removeMember(4, OWNER, BEN);
      expect(w.clearPositions.firstCall.args).to.deep.equal([{ userId: BEN, afterSlot: 3 }]);
      const entries = w.log.firstCall.args[0] as { target: string }[];
      expect(entries.map((e) => e.target)).to.deep.equal(['slot:5:driver', `user:${BEN}`]);
    });
  });

  describe('pins (Docs/Specs/schedule-locks-pins.md §2)', () => {
    it(`should let any member pin a slot, logged as a plan entry ${TestTypes.ORCHESTRATION}`, async () => {
      await service.setPin(4, BEN, 5, true);
      expect(w.setPin.firstCall.args).to.deep.equal([5, true, BEN]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: BEN,
          scope: 'plan',
          kind: 'pin',
          target: 'slot:5:pin',
          before: false,
          after: true,
        },
      ]);
    });

    it(`should write nothing when the slot already stands so ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [], [5]);
      await service.setPin(4, BEN, 5, true);
      await service.setPin(4, BEN, 6, false);
      expect(w.setPin.called || w.log.called).to.equal(false);
    });

    it(`should refuse a slot outside the plan, a driven one, a stranger and a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.setPin(4, BEN, 28, true))).to.equal('invalid');
      expect(await codeOf(service.setPin(4, STRANGER, 5, true))).to.equal('not_found');
      locked(row({ status: 'live', lockedThrough: 5 }));
      expect(await codeOf(service.setPin(4, BEN, 5, true))).to.equal('conflict');
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.setPin(4, BEN, 6, true))).to.equal('read_only');
      expect(w.setPin.called).to.equal(false);
    });

    it(`should undo a pin ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row(), MEMBERS, [], [5]);
      const change = logRow(5n, BEN, {
        kind: 'pin',
        target: 'slot:5:pin',
        before: false,
        after: true,
      });
      w.group.resolves({ group: groupRow(5n, BEN), entries: [change] });
      w.entriesOnTargets.resolves([change]);
      await service.undo(4, BEN, 5n);
      expect(w.setPin.firstCall.args).to.deep.equal([5, false, BEN]);
      expect((w.log.firstCall.args[0] as { kind: string; after: unknown }[])[0]).to.include({
        kind: 'pin',
        after: false,
      });
    });

    it(`should put pins back on restore, leaving driven slots ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'live', lockedThrough: 2 }), MEMBERS, [], [6]);
      w.group.resolves({ group: groupRow(3n, OWNER), entries: [] });
      w.planEntriesAfter.resolves([
        logRow(6n, OWNER, { kind: 'pin', target: 'slot:6:pin', before: false, after: true }),
        logRow(6n, OWNER, { kind: 'pin', target: 'slot:4:pin', before: true, after: false }),
        logRow(6n, OWNER, { kind: 'pin', target: 'slot:2:pin', before: true, after: false }),
      ]);
      await service.restore(4, BEN, 3n);
      expect(w.setPin.args).to.deep.equal([
        [4, true, BEN],
        [6, false, BEN],
      ]);
    });

    it(`should refuse a generated plan that changes a pinned slot ${TestTypes.ORCHESTRATION}`, async () => {
      locked(row({ status: 'final' }), MEMBERS, [], [3]);
      const body = {
        mode: 'fill' as const,
        candidate: 'even' as const,
        basedOn: '7',
        positions: [{ slotNo: 3, role: 'driver' as const, userId: BEN }],
      };
      expect(await codeOf(service.applyPlan(4, BEN, body))).to.equal('conflict');
      expect(w.setPosition.called).to.equal(false);
    });
  });

  describe('#updateMine', () => {
    const NOW = at('2026-12-19T12:00:00Z');
    const HOUR = '2027-01-23T20:00:00.000Z';

    it(`should write the caller's availability and log it in their own scope ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers(NOW);
      await service.updateMine(4, BEN, { availability: { [HOUR]: 'hard' } });
      clock.restore();
      expect(w.updateMember.firstCall.args).to.deep.equal([
        BEN,
        { availability: { [HOUR]: 'hard' }, availabilitySetAt: NOW },
      ]);
      expect(w.log.firstCall.args[0]).to.deep.equal([
        {
          userId: BEN,
          scope: 'member',
          kind: 'availability',
          target: `user:${BEN}`,
          before: {},
          after: { [HOUR]: 'hard' },
        },
      ]);
    });

    it(`should mark availability set but log nothing when it did not change ${TestTypes.ORCHESTRATION}`, async () => {
      await service.updateMine(4, BEN, { availability: {} });
      expect(w.updateMember.firstCall.args[1]).to.have.property('availabilitySetAt');
      expect(w.log.firstCall.args[0]).to.deep.equal([]);
    });

    it(`should write preferences and the alert lead time, one entry each ${TestTypes.ORCHESTRATION}`, async () => {
      const preferences = { preferredHours: [8], timeZone: 'Europe/London', targetStints: 3 };
      await service.updateMine(4, BEN, { preferences, alertLeadMin: 15 });
      expect(w.updateMember.firstCall.args[1]).to.include({
        timeZone: 'Europe/London',
        targetStints: 3,
        alertLeadMin: 15,
      });
      const logged = w.log.firstCall.args[0] as { kind: string; before: unknown }[];
      expect(logged.map((c) => [c.kind, c.before])).to.deep.equal([
        ['preferences', { preferredHours: [], timeZone: null, targetStints: null }],
        ['alert_lead', 10],
      ]);
    });

    it(`should write nothing for an unchanged alert lead time ${TestTypes.ORCHESTRATION}`, async () => {
      await service.updateMine(4, BEN, { alertLeadMin: 10 });
      expect(w.updateMember.called).to.equal(false);
    });

    it(`should refuse availability without a start time or outside the race ${TestTypes.ORCHESTRATION}`, async () => {
      expect(
        await codeOf(
          service.updateMine(4, BEN, { availability: { '2027-01-25T20:00:00.000Z': 'soft' } }),
        ),
      ).to.equal('invalid');
      locked(row({ startsAt: null }));
      expect(await codeOf(service.updateMine(4, BEN, { availability: {} }))).to.equal('invalid');
      expect(w.updateMember.called).to.equal(false);
    });

    it(`should refuse a stranger and a completed schedule ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await codeOf(service.updateMine(4, STRANGER, { alertLeadMin: 5 }))).to.equal(
        'not_found',
      );
      locked(row({ status: 'completed' }));
      expect(await codeOf(service.updateMine(4, BEN, { alertLeadMin: 5 }))).to.equal('read_only');
    });
  });

  describe('#list', () => {
    it(`should list the caller's schedules in the list's order ${TestTypes.ORCHESTRATION}`, async () => {
      dao.listFor.resolves([
        bundle(row({ id: 1, status: 'draft' })),
        bundle(row({ id: 2, status: 'signup_open', ownerId: BEN })),
      ]);
      const items = await service.list(OWNER);
      expect(items.map((i) => [i.id, i.isOwner])).to.deep.equal([
        [2, false],
        [1, true],
      ]);
      expect(items[0].slotCount).to.equal(27);
      expect(items[0].openPositions).to.equal(54);
      expect(items[0].warnings).to.equal(0);
      expect(items[0].missing).to.deep.equal([]);
    });

    it(`should count the open positions and warnings from the plan ${TestTypes.ORCHESTRATION}`, async () => {
      // Four slots in a row for the owner break the limit of three.
      dao.listFor.resolves([
        bundle(
          row(),
          MEMBERS,
          [1, 2, 3, 4].map((n) => position(n, 'driver', OWNER)),
        ),
      ]);
      const [item] = await service.list(OWNER);
      expect(item.openPositions).to.equal(50);
      expect(item.warnings).to.equal(1);
    });
  });
});
