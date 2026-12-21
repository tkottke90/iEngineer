import { expect } from 'chai';
import {
  checkSlotPlan,
  hourKey,
  hoursTouched,
  missingSettings,
  raceHours,
  slotsOf,
} from '../src/schedules.js';

describe('slotsOf', () => {
  it("returns the plan's own slots once it is re-timed (Docs/Specs/schedule-replan.md §1)", () => {
    const slotPlan = [
      { n: 1, startMin: 0, endMin: 60 },
      { n: 2, startMin: 60, endMin: 135 },
    ];
    const slots = slotsOf({ durationMin: 180, stintMin: 60, slotPlan });
    expect(slots).to.deep.equal(slotPlan);
    expect(slots[0]).to.not.equal(slotPlan[0]);
    expect(slotsOf({ durationMin: 120, stintMin: 60, slotPlan: null })).to.have.length(2);
  });

  it('gives equal slots when the stint length divides the race', () => {
    expect(slotsOf({ durationMin: 180, stintMin: 60 })).to.deep.equal([
      { n: 1, startMin: 0, endMin: 60 },
      { n: 2, startMin: 60, endMin: 120 },
      { n: 3, startMin: 120, endMin: 180 },
    ]);
  });

  it('ends with a shorter slot for whatever remains', () => {
    const slots = slotsOf({ durationMin: 1440, stintMin: 55 });
    expect(slots).to.have.length(27);
    expect(slots[25]).to.deep.equal({ n: 26, startMin: 1375, endMin: 1430 });
    expect(slots[26]).to.deep.equal({ n: 27, startMin: 1430, endMin: 1440 });
  });

  it('gives one slot when the stint is longer than the race', () => {
    expect(slotsOf({ durationMin: 30, stintMin: 55 })).to.deep.equal([
      { n: 1, startMin: 0, endMin: 30 },
    ]);
  });

  it('gives no slots until both settings are set', () => {
    expect(slotsOf({ durationMin: null, stintMin: 55 })).to.deep.equal([]);
    expect(slotsOf({ durationMin: 1440, stintMin: null })).to.deep.equal([]);
  });
});

describe('missingSettings', () => {
  it('names the unset required settings in order', () => {
    expect(missingSettings({ durationMin: null, stintMin: 55, lapTimeMs: null })).to.deep.equal([
      'durationMin',
      'lapTimeMs',
    ]);
    expect(missingSettings({ durationMin: 60, stintMin: 55, lapTimeMs: 100_000 })).to.deep.equal(
      [],
    );
  });
});

describe('race hours', () => {
  it('keys an instant by its UTC hour', () => {
    expect(hourKey(Date.parse('2027-01-23T19:42:10Z'))).to.equal('2027-01-23T19:00:00.000Z');
  });

  it('lists every hour the race window touches', () => {
    expect(raceHours({ startsAt: '2027-01-23T18:30:00Z', durationMin: 120 })).to.deep.equal([
      '2027-01-23T18:00:00.000Z',
      '2027-01-23T19:00:00.000Z',
      '2027-01-23T20:00:00.000Z',
    ]);
  });

  it('does not count the hour the window ends on', () => {
    expect(raceHours({ startsAt: '2027-01-23T18:00:00Z', durationMin: 60 })).to.deep.equal([
      '2027-01-23T18:00:00.000Z',
    ]);
    expect(hoursTouched(0, 3_600_000)).to.have.length(1);
  });

  it('has no hours without a start or a duration', () => {
    expect(raceHours({ startsAt: null, durationMin: 60 })).to.deep.equal([]);
    expect(raceHours({ startsAt: '2027-01-23T18:00:00Z', durationMin: null })).to.deep.equal([]);
  });
});

describe('checkSlotPlan', () => {
  const current = slotsOf({ durationMin: 240, stintMin: 60 });
  const slot = (n: number, startMin: number, endMin: number) => ({ n, startMin, endMin });

  it('takes a list that leaves what was driven where it was', () => {
    // Slot 2 is under way: it keeps its start and runs late; the rest follow.
    const later = [slot(1, 0, 60), slot(2, 60, 135), slot(3, 135, 195), slot(4, 195, 240)];
    expect(checkSlotPlan(later, current, 2)).to.equal(null);
  });

  it('refuses gaps in the numbering, empty slots and overlaps', () => {
    expect(checkSlotPlan([slot(1, 0, 60), slot(3, 60, 120)], current, 0)).to.match(/numbered/);
    expect(checkSlotPlan([slot(1, 0, 0)], current, 0)).to.match(/end after/);
    expect(checkSlotPlan([slot(1, 0, 60), slot(2, 50, 120)], current, 0)).to.match(/before slot 1/);
    expect(checkSlotPlan([], current, 0)).to.match(/at least one/);
  });

  it('refuses moving a driven slot, or the start of the one under way', () => {
    const moved = [slot(1, 0, 70), slot(2, 70, 130), slot(3, 130, 240)];
    expect(checkSlotPlan(moved, current, 2)).to.match(/Slot 1 has already been driven/);
    const restarted = [slot(1, 0, 60), slot(2, 65, 130), slot(3, 130, 240)];
    expect(checkSlotPlan(restarted, current, 2)).to.match(/Slot 2 has already started/);
  });
});
