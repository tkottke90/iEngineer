import {
  cleanHours,
  isDefaultDriving,
  isTimeZone,
  POSITION_ROLES,
  raceHours,
  resolvePreferences,
  SCHEDULE_LIMITS as L,
  type Availability,
  type DrivingPreferences,
  type MySchedulePatch,
  type SchedulePosition,
} from '@iracing-engineer/types';
import { z } from 'zod';
import type {
  MemberFields,
  NewScheduleChange,
  ScheduleMemberRow,
  ScheduleRow,
} from '../dao/schedules.dao.js';
import { ScheduleError } from '../errors/schedule-error.js';

const hours = z
  .array(z.number().int().min(0).max(23))
  .max(24)
  .refine((h) => new Set(h).size === h.length, 'Each hour can be picked once')
  .transform(cleanHours);
const timeZone = z.string().max(64).refine(isTimeZone, 'Must be a time zone, e.g. Europe/London');
const targetStints = z.number().int().min(L.targetStints.min).max(L.targetStints.max);

/** The driving preferences' keys, shared with the saved set's patch (`PreferencesPatchSchema`). */
export const drivingFields = {
  preferredHours: hours,
  timeZone: timeZone.nullable(),
  targetStints: targetStints.nullable(),
};

/** A whole set of driving preferences (PF2): preferred hours need the zone they are read in. */
export const DrivingPreferencesSchema = z
  .strictObject(drivingFields)
  .refine((d) => d.preferredHours.length === 0 || d.timeZone !== null, {
    message: 'Preferred hours need a time zone',
    path: ['timeZone'],
  });

export const PositionParamsSchema = z.object({
  id: z.coerce.number().int(),
  slotNo: z.coerce.number().int().min(1).max(10_000),
  role: z.enum(POSITION_ROLES),
});

export const PositionWriteSchema = z.strictObject({ userId: z.number().int().nullable() });

/** `PATCH /schedules/:id/me` (Docs/Specs/schedule-signup.md §3): the caller's own settings, at least one part. */
export const MySchedulePatchSchema = z
  .strictObject({
    availability: z.record(z.string(), z.enum(['soft', 'hard'])).optional(),
    preferences: DrivingPreferencesSchema.optional(),
    alertLeadMin: z.number().int().min(L.alertLeadMin.min).max(L.alertLeadMin.max).optional(),
  })
  .refine((p) => Object.keys(p).length > 0, 'Nothing to change');

/** Refuses availability for a schedule without a race window, or for an hour outside it. */
export function checkAvailability(row: ScheduleRow, availability: Availability): void {
  const window = raceHours({
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    durationMin: row.durationMin,
  });
  if (window.length === 0) {
    throw new ScheduleError(
      'invalid',
      'Availability needs the race’s start time and duration, which the owner sets',
    );
  }
  const hoursInRace = new Set(window);
  const outside = Object.keys(availability).find((key) => !hoursInRace.has(key));
  if (outside !== undefined) {
    throw new ScheduleError('invalid', `${outside} is not an hour of this race`);
  }
}

/** A stored availability map, keeping only the hours marked soft or hard. */
export function availabilityOf(stored: unknown): Availability {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
  const out: Availability = {};
  for (const [key, level] of Object.entries(stored)) {
    if (level === 'soft' || level === 'hard') out[key] = level;
  }
  return out;
}

export function drivingOf(member: ScheduleMemberRow): DrivingPreferences {
  return {
    preferredHours: [...member.preferredHours],
    timeZone: member.timeZone,
    targetStints: member.targetStints,
  };
}

const sameAvailability = (a: Availability, b: Availability) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

const sameDriving = (a: DrivingPreferences, b: DrivingPreferences) =>
  a.timeZone === b.timeZone &&
  a.targetStints === b.targetStints &&
  a.preferredHours.join() === b.preferredHours.join();

/**
 * The member row's new values and the log entries for a `PATCH /me`. Saving availability or preferences marks them
 * set even when nothing changed, since the member has now looked at them (SU14); only a change is logged.
 */
export function memberChanges(
  member: ScheduleMemberRow,
  patch: MySchedulePatch,
  now: Date,
): { fields: MemberFields; changes: NewScheduleChange[] } {
  const fields: MemberFields = {};
  const changes: NewScheduleChange[] = [];
  const entry = (kind: NewScheduleChange['kind'], before: unknown, after: unknown) =>
    changes.push({
      userId: member.userId,
      scope: 'member',
      kind,
      target: `user:${member.userId}`,
      before,
      after,
    });

  if (patch.availability) {
    const before = availabilityOf(member.availability);
    fields.availability = patch.availability;
    fields.availabilitySetAt = now;
    if (!sameAvailability(before, patch.availability)) {
      entry('availability', before, patch.availability);
    }
  }
  if (patch.preferences) {
    const before = drivingOf(member);
    Object.assign(fields, patch.preferences, { preferencesSetAt: now });
    if (!sameDriving(before, patch.preferences)) entry('preferences', before, patch.preferences);
  }
  if (patch.alertLeadMin !== undefined && patch.alertLeadMin !== member.alertLeadMin) {
    fields.alertLeadMin = patch.alertLeadMin;
    entry('alert_lead', member.alertLeadMin, patch.alertLeadMin);
  }
  return { fields, changes };
}

/** One `position` entry per position cleared, logged by `userId` (after: null). */
export function clearedEntries(
  positions: readonly SchedulePosition[],
  userId: number,
): NewScheduleChange[] {
  return [...positions]
    .sort((a, b) => a.slotNo - b.slotNo || a.role.localeCompare(b.role))
    .map((p) => ({
      userId,
      scope: 'plan',
      kind: 'position',
      target: positionTarget(p.slotNo, p.role),
      before: p.userId,
      after: null,
    }));
}

export const positionTarget = (slotNo: number, role: SchedulePosition['role']) =>
  `slot:${slotNo}:${role}`;

/** The user's saved driving preferences to copy on joining (PF7), or null when they saved none. */
export function savedDrivingOf(storedPreferences: unknown): DrivingPreferences | null {
  const { driving } = resolvePreferences(storedPreferences);
  return isDefaultDriving(driving) ? null : driving;
}
