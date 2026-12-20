import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  groupScope,
  isUndoable,
  overwrites,
  restorePositions,
  targetPhrase,
  undoCheck,
  type LogEntry,
  type LogGroup,
} from './schedule-undo.utils.js';

const TOM = 1;
const BEN = 2;
const NAMES = new Map([
  [TOM, 'Tom'],
  [BEN, 'Ben'],
]);
const OWNER = { userId: TOM, member: true, owner: true };
const MEMBER = { userId: BEN, member: true, owner: false };
const STRANGER = { userId: 9, member: false, owner: false };

let nextId = 1n;
const entry = (groupId: bigint, userId: number, over: Partial<LogEntry> = {}): LogEntry => ({
  id: nextId++,
  groupId,
  userId,
  scope: 'plan',
  kind: 'position',
  target: 'slot:7:driver',
  before: null,
  after: userId,
  ...over,
});
const group = (id: bigint, userId: number, over: Partial<LogGroup> = {}): LogGroup => ({
  id,
  userId,
  scope: 'plan',
  undoneById: null,
  ...over,
});

describe('schedule undo rules', () => {
  describe('groupScope', () => {
    it(`should take the widest scope of a group's entries ${TestTypes.UNIT}`, () => {
      expect(groupScope([{ scope: 'plan' }, { scope: 'setup' }])).to.equal('setup');
      expect(groupScope([{ scope: 'plan' }, { scope: 'member' }])).to.equal('member');
      expect(groupScope([{ scope: 'plan' }])).to.equal('plan');
    });
  });

  it(`should never undo a join, a removal, a creation, a copy or a correction ${TestTypes.UNIT}`, () => {
    expect(isUndoable([{ kind: 'position' }, { kind: 'setting' }])).to.equal(true);
    for (const kind of [
      'created',
      'copied',
      'member_joined',
      'member_removed',
      'correction',
    ] as const) {
      expect(isUndoable([{ kind }]), kind).to.equal(false);
    }
    expect(isUndoable([])).to.equal(false);
  });

  it(`should name what an entry changed ${TestTypes.UNIT}`, () => {
    expect(targetPhrase({ kind: 'position', target: 'slot:7:spotter' })).to.equal(
      "slot 7's spotter",
    );
    expect(targetPhrase({ kind: 'setting', target: 'stintMin' })).to.equal('the stint length');
    expect(targetPhrase({ kind: 'status', target: null })).to.equal('the status');
    expect(targetPhrase({ kind: 'correction', target: 'stint:7:driver' })).to.equal(
      "stint 7's driver",
    );
    expect(targetPhrase({ kind: 'correction', target: 'period:7:spotter' })).to.equal(
      "the period from stint 7's spotter",
    );
    expect(targetPhrase({ kind: 'fair_share', target: 'fair_share:3' })).to.equal(
      'the fair-share opt-out',
    );
    expect(targetPhrase({ kind: 'pin', target: 'slot:7:pin' })).to.equal("slot 7's pin");
  });

  describe('undoCheck', () => {
    const check = (
      g: LogGroup,
      entries: LogEntry[],
      later: LogEntry[] = [],
      actor = MEMBER,
      status: 'draft' | 'live' | 'completed' = 'draft',
    ) => undoCheck(g, entries, later, actor, status, NAMES);

    it(`should let any member undo a plan change nobody touched since ${TestTypes.UNIT}`, () => {
      expect(check(group(5n, TOM), [entry(5n, TOM)])).to.deep.equal({ ok: true });
      expect(check(group(5n, TOM), [entry(5n, TOM)], [], OWNER, 'live')).to.deep.equal({
        ok: true,
      });
    });

    it(`should refuse when a later change touched the same thing, naming it ${TestTypes.UNIT}`, () => {
      const verdict = check(group(5n, TOM), [entry(5n, TOM)], [entry(6n, BEN), entry(8n, BEN)]);
      expect(verdict).to.deep.equal({
        ok: false,
        code: 'conflict',
        reason: "Ben changed slot 7's driver after this. Undo that first.",
      });
    });

    it(`should not count a later change to something else ${TestTypes.UNIT}`, () => {
      const elsewhere = entry(6n, BEN, { target: 'slot:8:driver' });
      expect(check(group(5n, TOM), [entry(5n, TOM)], [elsewhere])).to.deep.equal({ ok: true });
    });

    it(`should refuse what is already undone ${TestTypes.UNIT}`, () => {
      const verdict = check(group(5n, TOM, { undoneById: 6n }), [entry(5n, TOM)]);
      expect(verdict).to.include({ ok: false, code: 'conflict' });
    });

    it(`should leave setup to the owner and a member's own settings to that member ${TestTypes.UNIT}`, () => {
      const setup = group(5n, TOM, { scope: 'setup' });
      const setting = entry(5n, TOM, { scope: 'setup', kind: 'setting', target: 'stintMin' });
      expect(check(setup, [setting])).to.include({ code: 'forbidden' });
      expect(check(setup, [setting], [], OWNER)).to.deep.equal({ ok: true });

      const own = group(5n, BEN, { scope: 'member' });
      const availability = entry(5n, BEN, {
        scope: 'member',
        kind: 'availability',
        target: 'user:2',
      });
      expect(check(own, [availability], [], OWNER)).to.include({ code: 'forbidden' });
      expect(check(own, [availability], [], MEMBER)).to.deep.equal({ ok: true });
    });

    it(`should check in the spec's order: completed, kind, undone, permission ${TestTypes.UNIT}`, () => {
      const joined = entry(5n, TOM, { kind: 'member_joined', target: 'user:1' });
      expect(check(group(5n, TOM), [joined], [], MEMBER, 'completed')).to.include({
        code: 'read_only',
      });
      expect(check(group(5n, TOM, { undoneById: 7n }), [joined])).to.include({ code: 'invalid' });
      expect(check(group(5n, TOM, { undoneById: 7n }), [entry(5n, TOM)], [], STRANGER)).to.include({
        code: 'conflict',
      });
      expect(check(group(5n, TOM), [entry(5n, TOM)], [], STRANGER)).to.include({
        code: 'not_found',
      });
    });

    it(`should allow undoing an undo, which is redo ${TestTypes.UNIT}`, () => {
      const undo = entry(6n, BEN, { before: TOM, after: null });
      expect(check(group(6n, BEN), [undo], [], OWNER)).to.deep.equal({ ok: true });
    });

    it(`should refuse a slot already driven ${TestTypes.UNIT}`, () => {
      const verdict = undoCheck(
        group(5n, TOM),
        [entry(5n, TOM)],
        [],
        MEMBER,
        'live',
        NAMES,
        (slot) => slot === 7,
      );
      expect(verdict).to.deep.equal({
        ok: false,
        code: 'conflict',
        reason: 'Slot 7 has already been driven',
      });
    });
  });

  describe('overwrites', () => {
    it(`should link a later change by someone else to the one it replaced ${TestTypes.UNIT}`, () => {
      // Given out of order: the rule sorts by entry id, the order they were written in.
      const first = entry(5n, TOM);
      const second = entry(6n, BEN);
      const { overwrote, overwrittenBy } = overwrites([second, first]);
      expect(overwrote.get(6n)).to.deep.equal([{ groupId: 5n, userId: TOM }]);
      expect(overwrittenBy.get(5n)).to.deep.equal([{ groupId: 6n, userId: BEN }]);
    });

    it(`should not count changing your own change ${TestTypes.UNIT}`, () => {
      const { overwrote } = overwrites([entry(5n, TOM), entry(6n, TOM)]);
      expect(overwrote.size).to.equal(0);
    });

    it(`should count an undo or a restore by someone else, against the change just before ${TestTypes.UNIT}`, () => {
      const { overwrote } = overwrites([
        entry(5n, TOM),
        entry(6n, BEN),
        entry(7n, TOM, { before: BEN, after: null }),
      ]);
      expect(overwrote.get(6n)).to.deep.equal([{ groupId: 5n, userId: TOM }]);
      expect(overwrote.get(7n)).to.deep.equal([{ groupId: 6n, userId: BEN }]);
    });
  });

  describe('restorePositions', () => {
    const at = (slotNo: number, userId: number) => ({ slotNo, role: 'driver' as const, userId });
    const later = (slot: number, before: number | null, after: number | null) =>
      entry(9n, BEN, { target: `slot:${slot}:driver`, before, after });

    it(`should put each position back to its value right after the point ${TestTypes.UNIT}`, () => {
      const writes = restorePositions(
        [at(1, BEN), at(2, BEN)],
        [later(1, TOM, BEN), later(1, BEN, 3), later(2, null, BEN)],
        6,
        [TOM, BEN],
      );
      expect(writes).to.deep.equal([
        { slotNo: 1, role: 'driver', userId: TOM },
        { slotNo: 2, role: 'driver', userId: null },
      ]);
    });

    it(`should keep untouched positions and write nothing already right ${TestTypes.UNIT}`, () => {
      expect(
        restorePositions([at(1, TOM), at(3, BEN)], [later(1, TOM, BEN)], 6, [TOM, BEN]),
      ).to.deep.equal([]);
    });

    it(`should skip slots that no longer exist and open former members' positions ${TestTypes.UNIT}`, () => {
      const writes = restorePositions([], [later(8, TOM, null), later(2, 5, null)], 6, [TOM, BEN]);
      expect(writes).to.deep.equal([]);
      const back = restorePositions([at(2, BEN)], [later(2, 5, BEN)], 6, [TOM, BEN]);
      expect(back).to.deep.equal([{ slotNo: 2, role: 'driver', userId: null }]);
    });
  });
});
