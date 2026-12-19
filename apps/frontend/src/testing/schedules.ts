import type { ScheduleDetail, ScheduleListItem } from '@iracing-engineer/types';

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

/** A schedule as its owner sees it: a Draft with three-hour stints over six hours, and one invited driver. */
export function detail(over: Partial<ScheduleDetail> = {}): ScheduleDetail {
  return {
    id: 4,
    name: 'Daytona 24',
    event: 'Daytona road course',
    startsAt: null,
    durationMin: 360,
    stintMin: 120,
    lapTimeMs: 105_300,
    maxStintsInRow: null,
    minRestMin: null,
    minStints: null,
    offPlanMin: 10,
    repairThresholdS: 180,
    repairAlerts: true,
    status: 'draft',
    members: [
      { userId: 1, name: 'Tom', colour: '#60a5fa', owner: true, joinedAt: '2026-12-18T09:00:00Z' },
      { userId: 2, name: 'Ben', colour: '#fb923c', owner: false, joinedAt: '2026-12-18T10:00:00Z' },
    ],
    invitePath: '/schedule/join/tok',
    can: { editSetup: true, setStatus: true, removeMember: true, copy: true, delete: true },
    lastEdit: { by: 'Tom', at: '2026-12-18T10:00:00Z' },
    ...over,
  };
}

/** What an invited driver may do: nothing but look. */
export const MEMBER_CAN: ScheduleDetail['can'] = {
  editSetup: false,
  setStatus: false,
  removeMember: false,
  copy: false,
  delete: false,
};
