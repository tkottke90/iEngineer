/** Race Control's answers: the race of `race.ts`, with what the other panels and drawers ask for. */
import type {
  CameraPanelState,
  CarState,
  DashboardDTO,
  LapRecord,
  LiveScopeMessage,
  NextStop,
  RaceEvent,
  RaceState,
  SessionEarlierLaps,
  SessionLap,
  SessionLaps,
  StrategySnapshot,
  TeamReport,
} from '@iracing-engineer/types';
import { APP_SHELL } from './app';
import { DASHBOARD, EVENTS, FUEL_SETTINGS, NOW, RACE, SESSION_KEY } from './race';

export { NOW, SESSION_KEY };

const HERO = 7;

export const SCOPE: LiveScopeMessage = {
  scope: { sessionKey: SESSION_KEY, carIdx: HERO, isAdmin: false },
  schedules: [],
  scheduleId: null,
};

/** An admin who may pick the car, in two Live schedules. */
export const ADMIN_SCOPE: LiveScopeMessage = {
  scope: { sessionKey: SESSION_KEY, carIdx: HERO, isAdmin: true },
  schedules: [
    { id: 4, name: 'Spa 8 Hours' },
    { id: 5, name: 'Sebring 6 Hours' },
  ],
  scheduleId: 4,
};

/** What Race Control asks for, around this race and dashboard. */
export function raceApi(
  race: RaceState = FIELD_RACE,
  dashboard: DashboardDTO = DASHBOARD,
): Record<string, unknown> {
  return {
    ...APP_SHELL,
    '/api/v1/dashboard': dashboard,
    '/api/v1/race-state': race,
    '/api/v1/fuel-settings/current': FUEL_SETTINGS,
  };
}

export function raceChannels(
  race: RaceState = FIELD_RACE,
  dashboard: DashboardDTO = DASHBOARD,
  events: RaceEvent[] = EVENTS,
): Record<string, unknown> {
  return { dashboard, race, events: { sessionId: SESSION_KEY, events } };
}

/** `race.ts`'s cars, each with its own pace, and gaps to the leader that agree with the battle figures. */
const PACE: Record<number, Partial<CarState>> = {
  12: { gapToLeader: 0, paceAvg: 137.9, bestLapTime: 137.4, lastLapTime: 137.8 },
  31: { gapToLeader: 7.0, paceAvg: 138.5, bestLapTime: 137.8, lastLapTime: 138.6 },
  7: { gapToLeader: 8.4, paceAvg: 138.3, bestLapTime: 137.9, lastLapTime: 138.4 },
  22: { gapToLeader: 9.2, paceAvg: 138.0, bestLapTime: 137.7, lastLapTime: 138.1 },
  40: { gapToLeader: 41.3, paceAvg: 139.1, bestLapTime: 138.4, lastLapTime: 152.6 },
  55: { gapToLeader: 52.8, paceAvg: 139.4, bestLapTime: 138.9, lastLapTime: 139.2 },
};

export const FIELD_RACE: RaceState = {
  ...RACE,
  field: Object.fromEntries(
    Object.values(RACE.field).map((c) => [c.carIdx, { ...c, ...PACE[c.carIdx] }]),
  ),
  hero: { ...RACE.hero!, ...PACE[HERO] },
};

/** A full course caution with a blue flag for us. */
export const CAUTION: RaceState = {
  ...FIELD_RACE,
  session: { ...RACE.session!, flags: 0x4000 | 0x0020 },
};

const event = (
  type: RaceEvent['type'],
  lapNumber: number,
  payload: Record<string, unknown>,
): RaceEvent => ({
  type,
  sessionId: SESSION_KEY,
  carIdx: typeof payload.carIdx === 'number' ? payload.carIdx : null,
  sessionTime: lapNumber * 138,
  lapNumber,
  lapDistPct: 0.5,
  payload,
});

/** Newest first: one of each kind the feed's filters sort. */
export const MANY_EVENTS: RaceEvent[] = [
  event('competitor:status_change', 12, { carIdx: 40, from: 'racing', to: 'stopped' }),
  event('session:flag_yellow', 12, {}),
  event('competitor:pit_exit', 11, { carIdx: 55 }),
  event('competitor:pit_entry', 11, { carIdx: 55 }),
  event('gap:battle', 10, { leadCarIdx: HERO, trailCarIdx: 22, gapSeconds: 0.9 }),
  event('competitor:position_change', 8, { carIdx: 31, from: 3, to: 2 }),
  event('gap:closing', 7, { leadCarIdx: 31, trailCarIdx: HERO, gapSeconds: 1.8 }),
  event('session:flag_green', 1, {}),
];

const lap = (n: number, lapTime: number, exclusions: LapRecord['exclusions'] = []): LapRecord => ({
  sessionKey: SESSION_KEY,
  lap: n,
  lapTime,
  fuelStart: 60 - n * 3.1,
  fuelEnd: 56.9 - n * 3.1,
  fuelUsed: 3.1,
  validForFuel: exclusions.length === 0,
  validForPace: exclusions.length === 0,
  exclusions,
  completedAt: NOW - (11 - n) * 138_000,
});

const PIT_LAPS: LapRecord[] = [
  lap(4, 150.9, ['in_lap']),
  lap(5, 152.1, ['out_lap']),
  lap(9, 137.9),
  lap(10, 138.4),
  lap(11, 138.4),
];

const NEXT_STOP: NextStop = {
  stintLaps: 22,
  stintSource: 'measured',
  fullStints: 0,
  fromLap: 5,
  currentLap: 12,
  pitLap: 25,
  lapsToGo: 13,
  basis: 'fuel',
  needsLastStop: false,
  splashUnknown: false,
  ahead: [{ lap: 25, inS: 1800, raceTimeS: 3420 }],
  moreAfter: null,
  noMoreStops: false,
  lastStop: { lap: 4, durationS: 41.2, mark: 'fill', auto: false, litres: null },
  figures: {
    fuelPerLap: { yours: 3.4, seen: 3.1 },
    lapTime: { yours: 138, seen: 138.3 },
    stintLaps: { yours: 24, seen: null },
  },
};

const STRATEGY: StrategySnapshot = {
  ...DASHBOARD.strategy!,
  laps: PIT_LAPS,
  pit: {
    ...DASHBOARD.strategy!.pit,
    lastStop: {
      sessionKey: SESSION_KEY,
      lap: 4,
      enteredAt: NOW - 1_100_000,
      exitedAt: NOW - 1_058_800,
      durationS: 41.2,
      fuelBefore: 31,
      fuelAfter: 68,
      fuelAdded: 37,
    } as StrategySnapshot['pit']['lastStop'],
    nextStop: NEXT_STOP,
  },
};

export const PIT_DASHBOARD: DashboardDTO = { ...DASHBOARD, strategy: STRATEGY };

const sessionLap = (
  n: number,
  lapTime: number,
  driverId: string,
  pit?: 'in' | 'out',
): SessionLap => ({
  lap: n,
  lapTime,
  fuelUsed: 3.1,
  validForPace: !pit,
  validForFuel: !pit,
  exclusions: pit ? [pit === 'in' ? 'in_lap' : 'out_lap'] : [],
  driverId,
});

export const LAPS: SessionLaps = {
  sessionKey: SESSION_KEY,
  carIdx: HERO,
  stints: [
    { stintNo: 1, driverId: '100002', driverName: 'Alex Moreau', startLap: 1, endLap: 6 },
    { stintNo: 2, driverId: '100007', driverName: 'Jordan Hayes', startLap: 7, endLap: null },
  ],
  laps: [
    sessionLap(1, 146.2, '100002'),
    sessionLap(2, 138.9, '100002'),
    sessionLap(3, 138.5, '100002'),
    sessionLap(4, 138.8, '100002'),
    sessionLap(5, 139.1, '100002'),
    sessionLap(6, 150.9, '100002', 'in'),
    sessionLap(7, 152.1, '100007', 'out'),
    sessionLap(8, 138.2, '100007'),
    sessionLap(9, 137.9, '100007'),
    sessionLap(10, 138.4, '100007'),
    sessionLap(11, 138.4, '100007'),
  ],
};

export const EARLIER: SessionEarlierLaps = {
  pending: false,
  sessions: [
    {
      sessionKey: 'docs-qualify',
      carIdx: HERO,
      sessionNum: 1,
      sessionType: 'Qualify',
      stints: [],
      laps: [sessionLap(1, 137.4, '100007'), sessionLap(2, 137.1, '100007')],
    },
  ],
};

const driver = (
  driverId: string,
  name: string,
  laps: number,
  over: Partial<TeamReport['drivers'][number]> = {},
): TeamReport['drivers'][number] => ({
  driverId,
  name,
  laps,
  paceLaps: laps - 3,
  avg: 138.4,
  stddev: 0.42,
  best: 137.6,
  incidents: 1,
  stints: [1],
  needed: 0,
  warning: false,
  optedOut: false,
  ...over,
});

export const TEAM: TeamReport = {
  sessionKey: SESSION_KEY,
  carIdx: HERO,
  race: true,
  laps: 11,
  projectedLaps: 30,
  unrecordedLaps: 0,
  fairShare: { laps: 8, driverCount: 3, source: 'schedule' },
  incidents: {
    total: 9,
    unassigned: 1,
    limits: { firstAt: 17, everyN: 8, dqAt: 40 },
    next: { kind: 'drive_through', at: 17, toGo: 8, warning: false },
    disqualified: false,
  },
  drivers: [
    driver('100002', 'Alex Moreau', 6, {
      paceLaps: 4,
      avg: 138.9,
      stddev: 0.61,
      best: 138.1,
      incidents: 6,
      stints: [6],
      needed: 2,
    }),
    driver('100007', 'Jordan Hayes', 5, { paceLaps: 4, incidents: 2, stints: [2], needed: 3 }),
    driver('100031', 'Priya Natarajan', 0, {
      paceLaps: 0,
      avg: null,
      stddev: null,
      best: null,
      incidents: 0,
      stints: [],
      needed: 8,
      warning: true,
    }),
  ],
};

const CAMERA: CameraPanelState = {
  available: true,
  reason: null,
  groups: [
    { group_num: 1, group_name: 'Nose' },
    { group_num: 9, group_name: 'Cockpit' },
    { group_num: 11, group_name: 'Chase' },
    { group_num: 15, group_name: 'TV1' },
  ],
  cars: Object.values(RACE.field).map((c) => ({
    carIdx: c.carIdx,
    carNumber: c.carNumber,
    driverName: c.driverName,
    position: c.position,
    isPlayer: c.carIdx === HERO,
  })),
  clients: [
    {
      clientId: 'rig-windows',
      platform: 'windows',
      available: true,
      reason: null,
      inCar: false,
      uiVisible: true,
      followSupported: true,
      current: { carIdx: HERO, carNumber: '7', group: 15, groupName: 'TV1', camera: 1 },
    },
  ],
  lastCommand: null,
};

export const CAMERA_DASHBOARD: DashboardDTO = { ...DASHBOARD, camera: CAMERA };
