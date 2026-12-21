import {
  SCHEDULE_LIMITS as L,
  SCHEDULE_SETTING_KEYS,
  SCHEDULE_STATUS_ORDER,
  slotsOf,
  type Range,
  type ScheduleSettings,
  type ScheduleSettingsPatch,
  type ScheduleStatus,
  type Slot,
} from '@iracing-engineer/types';
import { z } from 'zod';
import type { ScheduleRow } from '../dao/schedules.dao.js';

const int = (r: Range) => z.number().int().min(r.min).max(r.max);

/** A settings PATCH body (Docs/Specs/schedule-core.md §2, Validation): every field optional, null clears. */
export const ScheduleSettingsPatchSchema = z.strictObject({
  name: z.string().trim().min(1).max(L.nameLength).optional(),
  event: z
    .string()
    .trim()
    .max(L.eventLength)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  startsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  durationMin: int(L.durationMin).nullable().optional(),
  stintMin: int(L.stintMin).nullable().optional(),
  lapTimeMs: int(L.lapTimeMs).nullable().optional(),
  maxStintsInRow: int(L.maxStintsInRow).nullable().optional(),
  minRestMin: int(L.minRestMin).nullable().optional(),
  minStints: int(L.minStints).nullable().optional(),
  offPlanMin: int(L.offPlanMin).optional(),
  repairThresholdS: int(L.repairThresholdS).optional(),
  repairAlerts: z.boolean().optional(),
});

/** The columns that hold the settings; their names match the settings' keys. */
export type ScheduleSettingsFields = Pick<
  ScheduleRow,
  Exclude<keyof ScheduleSettings, 'startsAt'>
> & { startsAt: Date | null };

/** A row's settings in API form: times as UTC ISO strings. */
export function settingsOf(row: ScheduleSettingsFields): ScheduleSettings {
  return {
    name: row.name,
    event: row.event,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    durationMin: row.durationMin,
    stintMin: row.stintMin,
    lapTimeMs: row.lapTimeMs,
    maxStintsInRow: row.maxStintsInRow,
    minRestMin: row.minRestMin,
    minStints: row.minStints,
    offPlanMin: row.offPlanMin,
    repairThresholdS: row.repairThresholdS,
    repairAlerts: row.repairAlerts,
  };
}

/** A settings value written to a column: a time becomes a Date. */
export function fieldsOf(settings: ScheduleSettingsPatch): Partial<ScheduleSettingsFields> {
  const { startsAt, ...rest } = settings;
  return startsAt === undefined
    ? rest
    : { ...rest, startsAt: startsAt === null ? null : new Date(startsAt) };
}

export interface SettingChange {
  target: keyof ScheduleSettings;
  before: unknown;
  after: unknown;
}

/**
 * What a patch changes against the current settings: the changed values, and one change per field, so each can be
 * undone on its own. A field set to the value it has is no change. Times compare as instants, whatever their offset.
 */
export function diffSettings(
  current: ScheduleSettings,
  patch: ScheduleSettingsPatch,
): { changed: ScheduleSettingsPatch; changes: SettingChange[] } {
  const changed: Record<string, unknown> = {};
  const changes: SettingChange[] = [];
  for (const key of SCHEDULE_SETTING_KEYS) {
    let next = patch[key];
    if (next === undefined) continue;
    if (key === 'startsAt' && typeof next === 'string') next = new Date(next).toISOString();
    if (next === current[key]) continue;
    changed[key] = next;
    changes.push({ target: key, before: current[key], after: next });
  }
  return { changed: changed as ScheduleSettingsPatch, changes };
}

const COPY = ' (copy)';

/** A copy's name: `<name> (copy)`, the name cut so the whole fits the limit. */
export function copyName(name: string): string {
  const room = L.nameLength - COPY.length;
  return (name.length > room ? name.slice(0, room).trimEnd() : name) + COPY;
}

/** The list's order (P15): by status, then the most recently edited first. */
export function orderSchedules<T extends { status: ScheduleStatus; lastEdit: { at: string } }>(
  items: readonly T[],
): T[] {
  return [...items].sort(
    (a, b) =>
      SCHEDULE_STATUS_ORDER[a.status] - SCHEDULE_STATUS_ORDER[b.status] ||
      Date.parse(b.lastEdit.at) - Date.parse(a.lastEdit.at),
  );
}

const StoredSlots = z.array(
  z.object({ n: z.number().int().min(1), startMin: z.number(), endMin: z.number() }),
);

/** A schedule's stored slot list (Docs/Specs/schedule-replan.md §1), or null: what a bad shape reads as. */
export function slotPlanOf(stored: unknown): Slot[] | null {
  const parsed = StoredSlots.safeParse(stored);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

/** A schedule's slots: its own list once re-timed, else worked out from its settings. */
export const planSlotsOf = (
  row: Pick<ScheduleRow, 'durationMin' | 'stintMin' | 'slotPlan'>,
): Slot[] => slotsOf({ ...row, slotPlan: slotPlanOf(row.slotPlan) });
