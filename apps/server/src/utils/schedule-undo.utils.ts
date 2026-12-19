import type { ScheduleChangeScope } from '@iracing-engineer/types';

// The rules of change groups, undo and restore (Docs/Specs/schedule-undo-live.md §1): pure, so the service applies
// them inside its locked writes and the history works out the same answers for its pages.

/** A group's scope is the widest of its entries': setup if any, else member, else plan. It decides who may undo it. */
export function groupScope(
  entries: readonly { scope: ScheduleChangeScope }[],
): ScheduleChangeScope {
  if (entries.some((e) => e.scope === 'setup')) return 'setup';
  if (entries.some((e) => e.scope === 'member')) return 'member';
  return 'plan';
}
