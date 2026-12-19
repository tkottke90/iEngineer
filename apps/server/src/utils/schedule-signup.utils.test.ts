import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { ScheduleMemberRow, ScheduleRow } from '../dao/schedules.dao.js';
import { isScheduleError } from '../errors/schedule-error.js';
import {
  availabilityOf,
  checkAvailability,
  clearedEntries,
  memberChanges,
  MySchedulePatchSchema,
  PositionParamsSchema,
  savedDrivingOf,
} from './schedule-signup.utils.js';

const NOW = new Date('2026-12-19T12:00:00Z');

// The race: 19:30 for 90 minutes touches the 19:00, 20:00 and 21:00 hours.
const race = (over: Partial<ScheduleRow> = {}) =>
  ({ startsAt: new Date('2027-01-23T19:30:00Z'), durationMin: 90, ...over }) as ScheduleRow;

const member = (over: Partial<ScheduleMemberRow> = {}) =>
  ({
    userId: 2,
    availability: {},
    preferredHours: [],
    timeZone: null,
    targetStints: null,
    alertLeadMin: 10,
    ...over,
  }) as ScheduleMemberRow;

const codeOf = (fn: () => void) => {
  try {
    fn();
    return null;
  } catch (err) {
    return isScheduleError(err) ? err.code : String(err);
  }
};

describe('schedule signup utilities', () => {
  describe('MySchedulePatchSchema', () => {
    it(`should accept each part and refuse an empty patch ${TestTypes.UNIT}`, () => {
      expect(MySchedulePatchSchema.safeParse({ alertLeadMin: 15 }).success).to.equal(true);
      expect(
        MySchedulePatchSchema.safeParse({ availability: { '2027-01-23T19:00:00.000Z': 'hard' } })
          .success,
      ).to.equal(true);
      expect(MySchedulePatchSchema.safeParse({}).success).to.equal(false);
    });

    it(`should refuse unknown levels, keys and limits ${TestTypes.UNIT}`, () => {
      for (const body of [
        { availability: { '2027-01-23T19:00:00.000Z': 'open' } },
        { alertLeadMin: 0 },
        { alertLeadMin: 121 },
        { colour: 'red' },
      ]) {
        expect(MySchedulePatchSchema.safeParse(body).success, JSON.stringify(body)).to.equal(false);
      }
    });

    it(`should need a time zone for preferred hours ${TestTypes.UNIT}`, () => {
      const preferences = { preferredHours: [8], timeZone: null, targetStints: null };
      expect(MySchedulePatchSchema.safeParse({ preferences }).success).to.equal(false);
      expect(
        MySchedulePatchSchema.safeParse({
          preferences: { ...preferences, timeZone: 'America/Chicago' },
        }).success,
      ).to.equal(true);
    });
  });

  describe('PositionParamsSchema', () => {
    it(`should take a slot number from 1 and a known role ${TestTypes.UNIT}`, () => {
      expect(PositionParamsSchema.parse({ id: '4', slotNo: '7', role: 'spotter' })).to.deep.equal({
        id: 4,
        slotNo: 7,
        role: 'spotter',
      });
      expect(
        PositionParamsSchema.safeParse({ id: '4', slotNo: '0', role: 'driver' }).success,
      ).to.equal(false);
      expect(
        PositionParamsSchema.safeParse({ id: '4', slotNo: '1', role: 'pilot' }).success,
      ).to.equal(false);
    });
  });

  describe('checkAvailability', () => {
    it(`should accept the hours the race touches ${TestTypes.UNIT}`, () => {
      const availability = {
        '2027-01-23T19:00:00.000Z': 'soft',
        '2027-01-23T20:00:00.000Z': 'hard',
      } as const;
      expect(codeOf(() => checkAvailability(race(), availability))).to.equal(null);
    });

    it(`should refuse an hour outside the race, or a race without a window ${TestTypes.UNIT}`, () => {
      expect(
        codeOf(() => checkAvailability(race(), { '2027-01-23T22:00:00.000Z': 'hard' })),
      ).to.equal('invalid');
      expect(codeOf(() => checkAvailability(race({ startsAt: null }), {}))).to.equal('invalid');
      expect(codeOf(() => checkAvailability(race({ durationMin: null }), {}))).to.equal('invalid');
    });
  });

  it(`should read a stored availability map, keeping only soft and hard hours ${TestTypes.UNIT}`, () => {
    expect(availabilityOf({ a: 'soft', b: 'hard', c: 'open', d: 3 })).to.deep.equal({
      a: 'soft',
      b: 'hard',
    });
    expect(availabilityOf(null)).to.deep.equal({});
    expect(availabilityOf([])).to.deep.equal({});
  });

  describe('memberChanges', () => {
    it(`should log each changed part in the member's own scope ${TestTypes.UNIT}`, () => {
      const preferences = { preferredHours: [8], timeZone: 'Europe/London', targetStints: 2 };
      const { fields, changes } = memberChanges(
        member(),
        { availability: { h: 'soft' }, preferences, alertLeadMin: 20 },
        NOW,
      );
      expect(fields).to.deep.equal({
        availability: { h: 'soft' },
        availabilitySetAt: NOW,
        ...preferences,
        preferencesSetAt: NOW,
        alertLeadMin: 20,
      });
      expect(changes.map((c) => [c.scope, c.kind, c.target])).to.deep.equal([
        ['member', 'availability', 'user:2'],
        ['member', 'preferences', 'user:2'],
        ['member', 'alert_lead', 'user:2'],
      ]);
    });

    it(`should mark saved parts set without logging what did not change ${TestTypes.UNIT}`, () => {
      const stored = member({
        availability: { h: 'hard' },
        preferredHours: [8],
        timeZone: 'Europe/London',
        targetStints: 2,
      });
      const { fields, changes } = memberChanges(
        stored,
        {
          availability: { h: 'hard' },
          preferences: { preferredHours: [8], timeZone: 'Europe/London', targetStints: 2 },
          alertLeadMin: 10,
        },
        NOW,
      );
      expect(fields).to.include({ availabilitySetAt: NOW, preferencesSetAt: NOW });
      expect(fields).not.to.have.property('alertLeadMin');
      expect(changes).to.deep.equal([]);
    });
  });

  it(`should log one clear per position, in slot order ${TestTypes.UNIT}`, () => {
    const entries = clearedEntries(
      [
        { slotNo: 9, role: 'driver', userId: 3 },
        { slotNo: 8, role: 'spotter', userId: 2 },
      ],
      1,
    );
    expect(entries).to.deep.equal([
      {
        userId: 1,
        scope: 'plan',
        kind: 'position',
        target: 'slot:8:spotter',
        before: 2,
        after: null,
      },
      {
        userId: 1,
        scope: 'plan',
        kind: 'position',
        target: 'slot:9:driver',
        before: 3,
        after: null,
      },
    ]);
  });

  it(`should copy only a saved driving set that is not the default ${TestTypes.UNIT}`, () => {
    expect(savedDrivingOf({ driving: { targetStints: 3 } })).to.deep.equal({
      preferredHours: [],
      timeZone: null,
      targetStints: 3,
    });
    expect(savedDrivingOf({ streaming: { enabled: false } })).to.equal(null);
    expect(savedDrivingOf(null)).to.equal(null);
  });
});
