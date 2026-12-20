import { expect } from 'chai';
import { NO_ACTUALS, type ActualPeriod, type ScheduleActuals } from '../src/schedule-actuals.js';
import { forecastOf } from '../src/schedule-forecast.js';
import { suggestionsOf, type SuggestInput } from '../src/schedule-suggest.js';
import type { ScheduleDetailMember, SchedulePosition } from '../src/schedules.js';

// A 4 h race of 60 min stints from 12:00Z at a planned 2:00 lap. Slot 1 was Tom's; Ben is in slot 2 and in the pits
// for a repair with 10 min left, 20 min into an incident: off plan.
const TOM = 1;
const BEN = 2;
const ERIC = 3;
const T0 = Date.UTC(2027, 0, 23, 12, 0);
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

const member = (userId: number, name: string, over: Partial<ScheduleDetailMember> = {}) =>
  ({
    userId,
    name,
    colour: '#fff',
    owner: userId === TOM,
    joinedAt: at(-600),
    availability: {},
    availabilitySet: false,
    preferredHours: [],
    timeZone: null,
    targetStints: null,
    preferencesSet: false,
    alertLeadMin: 10,
    fairShareOptOut: false,
    ...over,
  }) as ScheduleDetailMember;

const pos = (slotNo: number, role: 'driver' | 'spotter', userId: number): SchedulePosition => ({
  slotNo,
  role,
  userId,
});

const POSITIONS = [
  pos(1, 'driver', TOM),
  pos(1, 'spotter', BEN),
  pos(2, 'driver', BEN),
  pos(2, 'spotter', ERIC),
  pos(3, 'driver', TOM),
  pos(3, 'spotter', ERIC),
  pos(4, 'driver', BEN),
  pos(4, 'spotter', TOM),
];

const period = (over: Partial<ActualPeriod>): ActualPeriod => ({
  slotNo: 1,
  driver: { userId: TOM, name: 'Tom' },
  startedAt: at(0),
  endedAt: at(60),
  laps: 30,
  stintNos: [1],
  running: false,
  affectedByGap: false,
  spotter: { driver: null, manual: null },
  manual: {},
  stints: [],
  ...over,
});

function scenario(
  over: {
    detail?: Partial<SuggestInput['detail']>;
    inPits?: boolean;
    incidentMin?: number;
    /** Ben's laps so far in slot 2. */
    laps?: number;
  } = {},
): SuggestInput {
  const detail: SuggestInput['detail'] = {
    startsAt: at(0),
    durationMin: 240,
    stintMin: 60,
    lapTimeMs: 120_000,
    maxStintsInRow: null,
    minRestMin: null,
    minStints: null,
    slotPlan: null,
    positions: POSITIONS,
    pins: [],
    lockedThrough: 2,
    members: [member(TOM, 'Tom'), member(BEN, 'Ben'), member(ERIC, 'Eric')],
    ...over.detail,
  };
  const inPits = over.inPits ?? true;
  const actuals: ScheduleActuals = {
    ...NO_ACTUALS,
    session: '9001:2',
    periods: [
      period({}),
      period({
        slotNo: 2,
        driver: { userId: BEN, name: 'Ben' },
        startedAt: at(60),
        endedAt: null,
        laps: over.laps ?? 10,
        stintNos: [2],
        running: true,
      }),
    ],
    stops: inPits
      ? [
          {
            lap: 40,
            enteredAt: at(85),
            exitedAt: null,
            durationS: 900,
            kind: 'repair',
            repair: { certainty: 'confirmed', leftS: 600, optLeftS: null },
            change: null,
            manual: null,
          },
        ]
      : [],
    incidents: [
      {
        startedAt: at(80),
        endedAt: null,
        costS: (over.incidentMin ?? 20) * 60,
        trigger: 'contact',
        stint: null,
        tow: null,
        repair: null,
        expectedBackAt: null,
      },
    ],
    lapsByDriver: [
      { driver: { userId: TOM, name: 'Tom' }, laps: 30 },
      { driver: { userId: BEN, name: 'Ben' }, laps: 10 },
    ],
  };
  const forecast = forecastOf({
    settings: { ...detail, offPlanMin: 10 },
    members: detail.members,
    positions: detail.positions,
    actuals,
    laps: [],
    race: { startedAt: at(0), endAt: at(240), endSource: 'session' },
    ended: false,
    now: at(100),
  });
  return { detail, actuals, forecast, now: at(100) };
}

const mins = (s: { slots: { n: number; startMin: number; endMin: number }[] }) =>
  s.slots.map((slot) => [slot.n, slot.startMin, slot.endMin]);

describe('suggestionsOf', () => {
  it('offers nothing while the schedule is on plan (A6c)', () => {
    // 20 laps in 40 min: slot 2 ends on time, and the incident has cost 5 min of a 10 min threshold.
    expect(suggestionsOf(scenario({ inPits: false, incidentMin: 5, laps: 20 }))).to.deep.equal([]);
  });

  it('keeps the driver in by default: the forecast becomes the plan (A11, A12)', () => {
    const [keep] = suggestionsOf(scenario());
    expect(keep).to.include({ kind: 'keep', title: 'Keep Ben in the car', isDefault: true });
    // Slot 2 runs 20 laps more plus the 10 min repair: to 14:30. Slot 4 is cut to the race end.
    expect(mins(keep!)).to.deep.equal([
      [1, 0, 60],
      [2, 60, 150],
      [3, 150, 210],
      [4, 210, 240],
    ]);
    expect(keep!.positions).to.deep.equal(POSITIONS);
    expect(keep!.effects).to.deep.include({ added: [], dropped: [], shortened: [4] });
    expect(keep!.effects.starts.map((s) => [s.slotNo, s.diffMin])).to.deep.equal([
      [3, 30],
      [4, 30],
    ]);
  });

  it('changes driver in the garage while in the pits, using the repair for a change that was due (A11)', () => {
    const suggestions = suggestionsOf(scenario());
    const change = suggestions.find((s) => s.kind === 'change_now')!;
    // Ben's turn ends with slot 2 anyway, so the repair is the handover.
    expect(change.title).to.equal('Use the repair for the driver change');
    // Out at 13:50, then 60 min slots, and the time left at the end becomes a slot with no driver.
    expect(mins(change)).to.deep.equal([
      [1, 0, 60],
      [2, 60, 110],
      [3, 110, 170],
      [4, 170, 230],
      [5, 230, 240],
    ]);
    expect(change.effects).to.deep.include({ added: [5], noDriver: [5] });
    const ben = change.effects.laps.drivers.find((d) => d.userId === BEN)!;
    expect(ben.after).to.be.lessThan(
      suggestions[0]!.effects.laps.drivers.find((d) => d.userId === BEN)!.after,
    );
  });

  it("hands the next slot to the next turn's driver when the turn would have gone on", () => {
    // Slot 3 is Ben's too: changing in the garage gives it to Tom, the next turn's driver.
    const positions = POSITIONS.map((p) =>
      p.slotNo === 3 && p.role === 'driver'
        ? pos(3, 'driver', BEN)
        : p.slotNo === 4 && p.role === 'driver'
          ? pos(4, 'driver', TOM)
          : p,
    );
    const change = suggestionsOf(scenario({ detail: { positions } })).find(
      (s) => s.kind === 'change_now',
    )!;
    expect(change.title).to.equal('Change driver in the garage');
    expect(change.changed).to.deep.equal([{ slotNo: 3, role: 'driver', from: BEN, to: TOM }]);
    expect(change.positions).to.deep.include(pos(3, 'driver', TOM));
  });

  it('offers no change in the garage once the car is out of the pits', () => {
    const kinds = suggestionsOf(scenario({ inPits: false, incidentMin: 20 })).map((s) => s.kind);
    expect(kinds).to.not.include('change_now');
  });

  describe('fixing the knock-on (A12)', () => {
    // Tom can't make 14:00–16:00: in the garage change, he spots slot 4 (14:50–15:50).
    const away = { [at(120)]: 'hard' as const, [at(180)]: 'hard' as const };
    const conflicted = () =>
      scenario({
        detail: {
          members: [
            member(TOM, 'Tom', { availability: away }),
            member(BEN, 'Ben'),
            member(ERIC, 'Eric'),
          ],
        },
      });

    it('gives only the positions in conflict to someone free, listing them', () => {
      const suggestions = suggestionsOf(conflicted());
      const fix = suggestions.find((s) => s.kind === 'resolve')!;
      expect(fix.title).to.equal('Change driver and fix the knock-on');
      expect(fix.changed.every((c) => c.from === TOM && c.slotNo > 2)).to.equal(true);
      expect(fix.changed.map((c) => c.to)).to.not.include(TOM);
      const change = suggestions.find((s) => s.kind === 'change_now')!;
      expect(fix.effects.warnings.length).to.be.lessThan(change.effects.warnings.length);
      expect(fix.slots).to.deep.equal(change.slots);
    });

    it('never touches a pinned slot, and is not offered when nothing can be fixed', () => {
      const pinned = conflicted();
      pinned.detail = { ...pinned.detail, pins: [3, 4] };
      expect(suggestionsOf(pinned).map((s) => s.kind)).to.not.include('resolve');
      expect(suggestionsOf(scenario()).map((s) => s.kind)).to.not.include('resolve');
    });
  });

  it('carries the team total and the fair share through unchanged, and each driver before and after', () => {
    const input = scenario();
    const [keep] = suggestionsOf(input);
    expect(keep!.effects.laps.team).to.equal(input.forecast.projectedLaps);
    expect(keep!.effects.fairShare).to.equal(input.forecast.fairShare.value);
    expect(keep!.effects.laps.drivers.map((d) => d.userId)).to.deep.equal([TOM, BEN, ERIC]);
  });
});
