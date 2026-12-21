import { expect } from 'chai';
import { SCHEDULE_LIMITS, type ScheduleSettings } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  copyName,
  diffSettings,
  fieldsOf,
  orderSchedules,
  planSlotsOf,
  ScheduleSettingsPatchSchema,
  settingsOf,
  slotPlanOf,
} from './schedule-settings.utils.js';

const SETTINGS: ScheduleSettings = {
  name: 'Daytona 24',
  event: null,
  startsAt: '2027-01-23T19:00:00.000Z',
  durationMin: 1440,
  stintMin: 55,
  lapTimeMs: null,
  maxStintsInRow: null,
  minRestMin: null,
  minStints: null,
  offPlanMin: 10,
  repairThresholdS: 180,
  repairAlerts: true,
};

const parse = (body: unknown) => ScheduleSettingsPatchSchema.safeParse(body);

describe('schedule settings', () => {
  describe('ScheduleSettingsPatchSchema', () => {
    it(`should accept each range's edges and refuse just past them ${TestTypes.UNIT}`, () => {
      const ranges = {
        durationMin: SCHEDULE_LIMITS.durationMin,
        stintMin: SCHEDULE_LIMITS.stintMin,
        lapTimeMs: SCHEDULE_LIMITS.lapTimeMs,
        maxStintsInRow: SCHEDULE_LIMITS.maxStintsInRow,
        minRestMin: SCHEDULE_LIMITS.minRestMin,
        minStints: SCHEDULE_LIMITS.minStints,
        offPlanMin: SCHEDULE_LIMITS.offPlanMin,
        repairThresholdS: SCHEDULE_LIMITS.repairThresholdS,
      };
      for (const [key, { min, max }] of Object.entries(ranges)) {
        expect(parse({ [key]: min }).success, `${key} ${min}`).to.equal(true);
        expect(parse({ [key]: max }).success, `${key} ${max}`).to.equal(true);
        expect(parse({ [key]: min - 1 }).success, `${key} ${min - 1}`).to.equal(false);
        expect(parse({ [key]: max + 1 }).success, `${key} ${max + 1}`).to.equal(false);
        expect(parse({ [key]: min + 0.5 }).success, `${key} fraction`).to.equal(false);
      }
    });

    it(`should let a nullable field be cleared, and not the thresholds ${TestTypes.UNIT}`, () => {
      expect(parse({ stintMin: null, maxStintsInRow: null, startsAt: null }).success).to.equal(
        true,
      );
      expect(parse({ offPlanMin: null }).success).to.equal(false);
      expect(parse({ repairThresholdS: null }).success).to.equal(false);
    });

    it(`should trim the name and refuse an empty or long one ${TestTypes.UNIT}`, () => {
      expect(parse({ name: '  Spa 24  ' }).data).to.deep.equal({ name: 'Spa 24' });
      expect(parse({ name: '   ' }).success).to.equal(false);
      expect(parse({ name: 'x'.repeat(81) }).success).to.equal(false);
    });

    it(`should store an empty event as none ${TestTypes.UNIT}`, () => {
      expect(parse({ event: '  ' }).data).to.deep.equal({ event: null });
    });

    it(`should need a start time with an offset ${TestTypes.UNIT}`, () => {
      expect(parse({ startsAt: '2027-01-23T14:00:00-05:00' }).success).to.equal(true);
      expect(parse({ startsAt: '2027-01-23T14:00:00' }).success).to.equal(false);
    });

    it(`should refuse an unknown field ${TestTypes.UNIT}`, () => {
      expect(parse({ status: 'live' }).success).to.equal(false);
    });
  });

  describe('diffSettings', () => {
    it(`should give one change per changed field ${TestTypes.UNIT}`, () => {
      const { changed, changes } = diffSettings(SETTINGS, {
        stintMin: 60,
        lapTimeMs: 105_000,
        repairAlerts: false,
      });
      expect(changed).to.deep.equal({ stintMin: 60, lapTimeMs: 105_000, repairAlerts: false });
      expect(changes).to.deep.equal([
        { target: 'stintMin', before: 55, after: 60 },
        { target: 'lapTimeMs', before: null, after: 105_000 },
        { target: 'repairAlerts', before: true, after: false },
      ]);
    });

    it(`should skip a field set to the value it has ${TestTypes.UNIT}`, () => {
      expect(diffSettings(SETTINGS, { stintMin: 55, event: null }).changes).to.deep.equal([]);
    });

    it(`should compare start times as instants ${TestTypes.UNIT}`, () => {
      const same = diffSettings(SETTINGS, { startsAt: '2027-01-23T14:00:00-05:00' });
      expect(same.changes).to.deep.equal([]);
      const later = diffSettings(SETTINGS, { startsAt: '2027-01-23T15:00:00-05:00' });
      expect(later.changed).to.deep.equal({ startsAt: '2027-01-23T20:00:00.000Z' });
    });
  });

  describe("the plan's slots (Docs/Specs/schedule-replan.md §1)", () => {
    it(`should read a stored list, and anything else as none ${TestTypes.UNIT}`, () => {
      const list = [{ n: 1, startMin: 0, endMin: 70 }];
      expect(slotPlanOf(list)).to.deep.equal(list);
      expect(slotPlanOf(null)).to.equal(null);
      expect(slotPlanOf([])).to.equal(null);
      expect(slotPlanOf([{ n: 0, startMin: 0 }])).to.equal(null);
      expect(slotPlanOf('slots')).to.equal(null);
    });

    it(`should give the stored list, else the slots the settings make ${TestTypes.UNIT}`, () => {
      const slotPlan = [{ n: 1, startMin: 0, endMin: 70 }];
      expect(planSlotsOf({ durationMin: 120, stintMin: 60, slotPlan })).to.deep.equal(slotPlan);
      expect(planSlotsOf({ durationMin: 120, stintMin: 60, slotPlan: null })).to.have.length(2);
    });
  });

  describe('settingsOf and fieldsOf', () => {
    it(`should turn the start time between a Date and an ISO string ${TestTypes.UNIT}`, () => {
      const fields = fieldsOf(SETTINGS);
      expect(fields.startsAt).to.deep.equal(new Date(SETTINGS.startsAt!));
      expect(settingsOf(fields as Parameters<typeof settingsOf>[0])).to.deep.equal(SETTINGS);
      expect(fieldsOf({ startsAt: null })).to.deep.equal({ startsAt: null });
      expect(fieldsOf({ stintMin: 60 })).to.deep.equal({ stintMin: 60 });
    });
  });

  describe('copyName', () => {
    it(`should add (copy) to the name ${TestTypes.UNIT}`, () => {
      expect(copyName('Spa 24')).to.equal('Spa 24 (copy)');
    });

    it(`should cut a long name so the copy fits the limit ${TestTypes.UNIT}`, () => {
      const name = copyName('x'.repeat(80));
      expect(name).to.have.length(80);
      expect(name.endsWith(' (copy)')).to.equal(true);
    });
  });

  describe('orderSchedules', () => {
    it(`should order by status, then the latest edit first ${TestTypes.UNIT}`, () => {
      const item = (id: number, status: string, at: string) =>
        ({ id, status, lastEdit: { at } }) as Parameters<typeof orderSchedules>[0][number] & {
          id: number;
        };
      const ordered = orderSchedules([
        item(1, 'completed', '2026-12-18T10:00:00Z'),
        item(2, 'draft', '2026-12-17T10:00:00Z'),
        item(3, 'draft', '2026-12-18T10:00:00Z'),
        item(4, 'final', '2026-12-01T10:00:00Z'),
        item(5, 'signup_open', '2026-12-01T10:00:00Z'),
        item(6, 'live', '2026-12-01T10:00:00Z'),
      ]);
      expect(ordered.map((i) => i.id)).to.deep.equal([6, 5, 4, 3, 2, 1]);
    });
  });
});
