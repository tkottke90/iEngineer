import { expect } from 'chai';
import { checkPlan, type PlanInput, type PlanMember } from '../src/schedule-check.js';
import type { PositionRole, SchedulePosition } from '../src/schedules.js';

const TOM = 1;
const BEN = 2;
const ANN = 3;

const member = (userId: number, over: Partial<PlanMember> = {}): PlanMember => ({
  userId,
  availability: {},
  availabilitySet: false,
  preferredHours: [],
  timeZone: null,
  targetStints: null,
  preferencesSet: false,
  ...over,
});

/** Six one-hour slots from 12:00 UTC, 100-second laps, three members, no rules. */
function plan(
  over: Partial<PlanInput> = {},
  settings: Partial<PlanInput['settings']> = {},
): PlanInput {
  return {
    settings: {
      startsAt: '2027-01-23T12:00:00Z',
      durationMin: 360,
      stintMin: 60,
      lapTimeMs: 100_000,
      maxStintsInRow: null,
      minRestMin: null,
      minStints: null,
      ...settings,
    },
    members: [member(TOM), member(BEN), member(ANN)],
    positions: [],
    ...over,
  };
}

const at = (slotNo: number, userId: number, role: PositionRole = 'driver'): SchedulePosition => ({
  slotNo,
  role,
  userId,
});

/** Drivers for slots 1, 2, … in order; 0 leaves the slot empty. */
const drivers = (...ids: number[]) => ids.flatMap((id, i) => (id === 0 ? [] : [at(i + 1, id)]));

const rules = (input: PlanInput) => checkPlan(input).warnings.map((w) => w.rule);

describe('checkPlan', () => {
  describe('turns', () => {
    it('splits turns where the driver changes', () => {
      const { turns } = checkPlan(plan({ positions: drivers(TOM, TOM, BEN, TOM) }));
      expect(turns).to.deep.equal([
        { userId: TOM, slots: [1, 2] },
        { userId: BEN, slots: [3] },
        { userId: TOM, slots: [4] },
      ]);
    });

    it('ends a turn at an empty driver position', () => {
      const { turns } = checkPlan(plan({ positions: drivers(TOM, 0, TOM) }));
      expect(turns).to.deep.equal([
        { userId: TOM, slots: [1] },
        { userId: TOM, slots: [3] },
      ]);
    });
  });

  describe('availability', () => {
    it('takes the worse level of the two hours a 55-minute slot touches', () => {
      // Slot 2 runs 12:55–13:50: soft at 12:00, hard at 13:00.
      const input = plan(
        {
          members: [
            member(TOM, {
              availability: {
                '2027-01-23T12:00:00.000Z': 'soft',
                '2027-01-23T13:00:00.000Z': 'hard',
              },
            }),
          ],
          positions: [at(2, TOM)],
        },
        { stintMin: 55 },
      );
      const { warnings, notes } = checkPlan(input);
      expect(warnings).to.deep.equal([{ rule: 'availability', userId: TOM, slots: [2] }]);
      expect(notes).to.deep.equal([]);
    });

    it('makes soft availability a note, not a warning', () => {
      const input = plan({
        members: [member(TOM, { availability: { '2027-01-23T13:00:00.000Z': 'soft' } })],
        positions: [at(2, TOM)],
      });
      const { warnings, notes } = checkPlan(input);
      expect(warnings).to.deep.equal([]);
      expect(notes).to.deep.equal([{ userId: TOM, slotNo: 2, role: 'driver' }]);
    });

    it('applies to the spotter as to the driver', () => {
      const input = plan({
        members: [
          member(TOM, { availability: { '2027-01-23T14:00:00.000Z': 'hard' } }),
          member(BEN),
        ],
        positions: [at(3, BEN), at(3, TOM, 'spotter')],
      });
      expect(checkPlan(input).warnings).to.deep.equal([
        { rule: 'availability', userId: TOM, slots: [3] },
      ]);
    });

    it('is skipped without a start time', () => {
      const input = plan(
        {
          members: [member(TOM, { availability: { '2027-01-23T12:00:00.000Z': 'hard' } })],
          positions: [at(1, TOM)],
        },
        { startsAt: null },
      );
      expect(checkPlan(input).warnings).to.deep.equal([]);
    });
  });

  it('warns when one member is the driver and the spotter of a slot', () => {
    const input = plan({
      positions: [at(2, BEN), at(2, BEN, 'spotter'), at(3, BEN), at(3, TOM, 'spotter')],
    });
    expect(checkPlan(input).warnings).to.deep.equal([
      { rule: 'spotterIsDriver', userId: BEN, slots: [2] },
    ]);
  });

  describe('max stints in a row', () => {
    it('allows a turn at the limit and warns one past it', () => {
      expect(rules(plan({ positions: drivers(TOM, TOM) }, { maxStintsInRow: 2 }))).to.deep.equal(
        [],
      );
      expect(
        checkPlan(plan({ positions: drivers(TOM, TOM, TOM) }, { maxStintsInRow: 2 })).warnings,
      ).to.deep.equal([{ rule: 'maxStintsInRow', userId: TOM, slots: [1, 2, 3] }]);
    });

    it('is off at null', () => {
      expect(rules(plan({ positions: drivers(TOM, TOM, TOM, TOM, TOM, TOM) }))).to.deep.equal([]);
    });
  });

  describe('min rest', () => {
    it('measures from the end of one turn to the start of the next', () => {
      // Tom drives 12–14, rests 14–15 and 15–16, drives again at 16: two hours of rest.
      const positions = drivers(TOM, TOM, BEN, ANN, TOM);
      expect(rules(plan({ positions }, { minRestMin: 120 }))).to.deep.equal([]);
      expect(checkPlan(plan({ positions }, { minRestMin: 121 })).warnings).to.deep.equal([
        { rule: 'minRest', userId: TOM, slots: [5] },
      ]);
    });

    it('does not count slots inside one turn as rest', () => {
      expect(rules(plan({ positions: drivers(TOM, TOM, TOM) }, { minRestMin: 600 }))).to.deep.equal(
        [],
      );
    });

    it('is off at null', () => {
      expect(rules(plan({ positions: drivers(TOM, BEN, TOM) }))).to.deep.equal([]);
    });
  });

  describe('min stints', () => {
    it('warns for each member below the limit, one with no slots included', () => {
      const { warnings } = checkPlan(plan({ positions: drivers(TOM, TOM, BEN) }, { minStints: 2 }));
      expect(warnings).to.deep.equal([
        { rule: 'minStints', userId: BEN, slots: [] },
        { rule: 'minStints', userId: ANN, slots: [] },
      ]);
    });

    it('is off at null', () => {
      expect(rules(plan({ positions: drivers(TOM) }))).to.deep.equal([]);
    });
  });

  it('lists warnings by rule, then first slot, then member', () => {
    const input = plan(
      {
        members: [
          member(TOM, { availability: { '2027-01-23T16:00:00.000Z': 'hard' } }),
          member(BEN),
        ],
        positions: [...drivers(BEN, BEN, BEN, BEN, TOM), at(1, BEN, 'spotter')],
      },
      { maxStintsInRow: 3, minStints: 1 },
    );
    expect(rules(input)).to.deep.equal(['availability', 'spotterIsDriver', 'maxStintsInRow']);
  });

  describe('totals and the fair share', () => {
    it('counts each member’s positions and projected laps', () => {
      const { totals } = checkPlan(
        plan(
          { positions: [...drivers(TOM, TOM, BEN), at(1, BEN, 'spotter')] },
          { durationMin: 150 },
        ),
      );
      // Slots: 60, 60, 30 minutes. 60 minutes at 100 s a lap is 36 laps.
      expect(totals).to.deep.equal([
        { userId: TOM, driving: 2, spotting: 0, projectedLaps: 72, target: null },
        { userId: BEN, driving: 1, spotting: 1, projectedLaps: 18, target: null },
        { userId: ANN, driving: 0, spotting: 0, projectedLaps: 0, target: null },
      ]);
    });

    it('rounds the fair share up from the planned lap total and the roster count', () => {
      // 360 minutes at 100 s is 216 laps; 216 / 3 × 0.25 = 18 exactly.
      expect(checkPlan(plan()).fairShare).to.deep.equal({
        lapTotal: 216,
        laps: 18,
        driverCount: 3,
        standIn: true,
      });
      // 1440 minutes at 105.3 s is 820.5 laps; 820.5 / 4 × 0.25 = 51.28, so 52.
      const long = plan(
        { members: [member(TOM), member(BEN), member(ANN), member(4)] },
        { durationMin: 1440, lapTimeMs: 105_300 },
      );
      expect(checkPlan(long).fairShare?.laps).to.equal(52);
    });

    it('has no fair share or projected laps without a lap time', () => {
      const check = checkPlan(plan({ positions: drivers(TOM) }, { lapTimeMs: null }));
      expect(check.fairShare).to.equal(null);
      expect(check.totals[0].projectedLaps).to.equal(null);
    });
  });

  describe('unmet preferences', () => {
    it('reports a driving count that misses the target', () => {
      const input = plan({
        members: [member(TOM, { targetStints: 3 })],
        positions: drivers(TOM, TOM),
      });
      expect(checkPlan(input).unmet).to.deep.equal([
        { userId: TOM, target: { driving: 2, target: 3 }, outsideHours: [] },
      ]);
    });

    it('reads preferred hours in the member’s own time zone', () => {
      // New York is UTC-5 in January: slot 1 is 07:00–08:00 there, slot 3 is 09:00–10:00.
      const input = plan({
        members: [member(TOM, { preferredHours: [7, 8], timeZone: 'America/New_York' })],
        positions: [at(1, TOM), at(2, TOM), at(3, TOM)],
      });
      expect(checkPlan(input).unmet).to.deep.equal([
        { userId: TOM, target: null, outsideHours: [3] },
      ]);
    });

    it('counts a slot that runs into an hour outside the preferred ones', () => {
      // A 90-minute stint: slot 1 runs 07:00–08:30 in New York.
      const input = plan(
        {
          members: [member(TOM, { preferredHours: [7], timeZone: 'America/New_York' })],
          positions: [at(1, TOM)],
        },
        { stintMin: 90 },
      );
      expect(checkPlan(input).unmet[0].outsideHours).to.deep.equal([1]);
    });

    it('reports nothing for a member with no preferences or no start time', () => {
      expect(checkPlan(plan({ positions: drivers(TOM) })).unmet).to.deep.equal([]);
      const noStart = plan(
        {
          members: [member(TOM, { preferredHours: [3], timeZone: 'America/New_York' })],
          positions: drivers(TOM),
        },
        { startsAt: null },
      );
      expect(checkPlan(noStart).unmet).to.deep.equal([]);
    });
  });

  it('reads progress from positions held and the two settings', () => {
    const input = plan({
      members: [
        member(TOM, { availabilitySet: true, preferencesSet: true }),
        member(BEN, { availabilitySet: true }),
        member(ANN),
      ],
      positions: [at(1, TOM)],
    });
    expect(checkPlan(input).progress).to.deep.equal([
      { userId: TOM, state: 'done' },
      { userId: BEN, state: 'partly' },
      { userId: ANN, state: 'not_started' },
    ]);
  });

  it('counts open positions and ignores positions on missing slots or held by non-members', () => {
    const input = plan({ positions: [at(1, TOM), at(1, BEN, 'spotter'), at(7, TOM), at(2, 99)] });
    const check = checkPlan(input);
    expect(check.openPositions).to.equal(10);
    expect(check.turns).to.deep.equal([{ userId: TOM, slots: [1] }]);
  });

  it('has no slots, turns or open positions until the plan has slots', () => {
    const check = checkPlan(plan({ positions: drivers(TOM) }, { stintMin: null }));
    expect(check.slots).to.deep.equal([]);
    expect(check.openPositions).to.equal(0);
    expect(check.turns).to.deep.equal([]);
  });
});
