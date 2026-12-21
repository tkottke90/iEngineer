import type {
  ScheduleChangeGroup,
  ScheduleDetail,
  ScheduleDetailMember,
  ScheduleForecast,
  ScheduleListItem,
} from '@iracing-engineer/types';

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
    warnings: 0,
    missing: [],
    roster: [],
    owner: { userId: 1, name: 'Tom' },
    isOwner: true,
    lastEdit: { by: 'Tom', at: '2026-12-18T10:00:00Z' },
    ...over,
  };
}

/** A roster member who has not set anything of their own yet. */
export function member(
  over: Partial<ScheduleDetailMember> & Pick<ScheduleDetailMember, 'userId' | 'name' | 'colour'>,
): ScheduleDetailMember {
  return {
    owner: false,
    joinedAt: '2026-12-18T10:00:00Z',
    availability: {},
    availabilitySet: false,
    preferredHours: [],
    timeZone: null,
    targetStints: null,
    preferencesSet: false,
    alertLeadMin: 10,
    fairShareOptOut: false,
    ...over,
  };
}

/** A schedule that is not linked to a session. */
export const NO_LINK: ScheduleDetail['link'] = {
  state: 'none',
  sessionBase: null,
  carIdx: null,
  car: null,
  session: null,
  window: null,
};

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
      member({
        userId: 1,
        name: 'Tom',
        colour: '#60a5fa',
        owner: true,
        joinedAt: '2026-12-18T09:00:00Z',
      }),
      member({ userId: 2, name: 'Ben', colour: '#fb923c' }),
    ],
    you: 1,
    lastGroupId: '7',
    positions: [],
    lockedThrough: 0,
    pins: [],
    slotPlan: null,
    invitePath: '/schedule/join/tok',
    can: {
      editSetup: true,
      setStatus: true,
      removeMember: true,
      copy: true,
      delete: true,
      setPosition: true,
      editOwn: true,
      generate: true,
      regenerate: true,
      link: true,
      goLive: true,
      endRace: false,
    },
    link: NO_LINK,
    lastEdit: { by: 'Tom', at: '2026-12-18T10:00:00Z' },
    ...over,
  };
}

/** What an invited driver may do: sign up and set their own settings, but not change the setup. */
export const MEMBER_CAN: ScheduleDetail['can'] = {
  editSetup: false,
  setStatus: false,
  removeMember: false,
  copy: false,
  delete: false,
  setPosition: true,
  editOwn: true,
  generate: true,
  regenerate: false,
  link: false,
  goLive: false,
  endRace: false,
};

/** A change group by Tom setting the stint length, which the caller may undo. */
export function group(id: string, over: Partial<ScheduleChangeGroup> = {}): ScheduleChangeGroup {
  return {
    id,
    at: '2026-12-18T10:00:00Z',
    by: 'Tom',
    byUserId: 1,
    scope: 'setup',
    action: 'edit',
    reverts: null,
    restoreTo: null,
    candidate: null,
    undoneBy: null,
    entries: [{ scope: 'setup', kind: 'setting', target: 'stintMin', before: 55, after: 60 }],
    undo: { ok: true },
    overwrote: [],
    overwrittenBy: [],
    ...over,
  };
}

/**
 * A forecast before the race: the plan of `detail({ startsAt })` from 12:00Z, three 2 h slots at the planned 1:45.3,
 * on plan.
 */
export function forecast(over: Partial<ScheduleForecast> = {}): ScheduleForecast {
  const at = (h: number) => `2027-01-23T${String(12 + h).padStart(2, '0')}:00:00.000Z`;
  return {
    basis: 'plan',
    raceStart: at(0),
    raceEnd: { at: at(6), source: 'plan' },
    lapTime: { workingMs: 105_300, source: 'planned', averageMs: 105_300 },
    projectedLaps: 205,
    slots: [1, 2, 3].map((n) => ({
      slotNo: n,
      state: 'ahead' as const,
      driverId: null,
      spotterId: null,
      plannedStart: at((n - 1) * 2),
      start: at((n - 1) * 2),
      end: at(n * 2),
      diffMin: 0,
    })),
    nextTurn: null,
    members: [
      { userId: 1, nextDrive: null, nextSpot: null },
      { userId: 2, nextDrive: null, nextSpot: null },
    ],
    plan: {
      state: 'on',
      since: null,
      driftMin: 0,
      thresholdMin: 10,
      running: null,
      slackMin: 0,
      incidents: [],
    },
    fairShare: { value: 103, driverCount: 2, standIn: true, drivers: [] },
    ...over,
  };
}
