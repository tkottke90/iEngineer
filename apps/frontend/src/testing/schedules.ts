import type { ScheduleListItem } from '@iracing-engineer/types';

/** A schedule list entry for tests: a Draft the caller owns, fully set up. */
export function listItem(over: Partial<ScheduleListItem> = {}): ScheduleListItem {
  return {
    id: 1,
    name: 'Daytona 24',
    event: 'Daytona road course',
    status: 'draft',
    startsAt: null,
    durationMin: 1440,
    stintMin: 55,
    slotCount: 27,
    openPositions: 54,
    missing: [],
    roster: [],
    owner: { userId: 1, name: 'Tom' },
    isOwner: true,
    lastEdit: { by: 'Tom', at: '2026-12-18T10:00:00Z' },
    ...over,
  };
}
