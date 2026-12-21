import { slotsOf, type ScheduleDetail } from '@iracing-engineer/types';

// Pure helpers for Race Control's Schedule view (Docs/Specs/schedule-live-view.md §2).

const MINUTE_MS = 60_000;

/** How far the forecast runs from the plan: `Behind plan +6 min`, `Ahead of plan −2 min`; null within a minute. */
export function driftText(driftMin: number | null): string | null {
  if (driftMin === null || Math.abs(driftMin) <= 1) return null;
  return driftMin > 0 ? `Behind plan +${driftMin} min` : `Ahead of plan −${-driftMin} min`;
}

/** A difference from the plan in whole minutes: `+6 min`, `−2 min`, `on time`. */
export function diffText(diffMin: number): string {
  if (diffMin === 0) return 'on time';
  return diffMin > 0 ? `+${diffMin} min` : `−${-diffMin} min`;
}

/** A span of time as `19:55:00`; never negative. */
export function hmsText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

/** How long until a time: `in 42 min`, `in 1 h 05 min`, `now` once it is under a minute away or past. */
export function countdownText(iso: string, nowMs: number): string {
  const min = Math.round((Date.parse(iso) - nowMs) / MINUTE_MS);
  if (min < 1) return 'now';
  if (min < 60) return `in ${min} min`;
  return `in ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

/** A member's name by user id; null for nobody, `Someone` for an id not on the roster. */
export function nameOf(d: Pick<ScheduleDetail, 'members'>, userId: number | null): string | null {
  if (userId === null) return null;
  return d.members.find((m) => m.userId === userId)?.name ?? 'Someone';
}

/** When the plan has a slot end, from its start time and its own slots; null without a start time. */
export function plannedEndOf(
  d: Pick<ScheduleDetail, 'startsAt' | 'durationMin' | 'stintMin' | 'slotPlan'>,
  slotNo: number,
): string | null {
  const slot = slotsOf(d).find((s) => s.n === slotNo);
  if (!slot || d.startsAt === null) return null;
  return new Date(Date.parse(d.startsAt) + slot.endMin * MINUTE_MS).toISOString();
}
