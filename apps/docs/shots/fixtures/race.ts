/** A GT3 race at Spa, lap 12: the user's car third, a leader being caught and a car stopped on track. */
import type {
  CarState,
  DashboardDTO,
  EventType,
  LapRecord,
  RaceEvent,
  RaceState,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { samples } from '../../../frontend/src/dashboard/samples';

export const NOW = samples.live.generatedAt;
export const SESSION_KEY = 'docs-race';
const HERO = 7;

function car(
  carIdx: number,
  driverName: string,
  position: number,
  over: Partial<CarState> = {},
): CarState {
  return {
    carIdx,
    driverName,
    carNumber: String(carIdx),
    teamName: `${driverName.split(' ')[1]} Racing`,
    carClassId: 1,
    lapDistPct: 0.43,
    trackSurface: 3,
    position,
    classPosition: position,
    lapCompleted: 11,
    lastLapTime: 138.4,
    bestLapTime: 137.9,
    estimatedLapTime: 138.2,
    gapToLeader: (position - 1) * 4.2,
    onPitRoad: false,
    tireCompound: null,
    fastRepairsUsed: 0,
    pitEntryTime: null,
    pitExitTime: null,
    lastPitLap: null,
    lapsSinceLastPit: null,
    estimatedPitDuration: null,
    pitStops: 0,
    driverId: String(100000 + carIdx),
    stintNo: 1,
    stintStartedAt: NOW - 1_620_000,
    status: 'racing',
    paceAvg: 138.3,
    paceLaps: 5,
    driversSeen: 1,
    startPosition: { classPosition: position, lap: 1 },
    ...over,
  };
}

const CARS = [
  car(12, 'Alex Moreau', 1, { lapDistPct: 0.47 }),
  car(31, 'Priya Natarajan', 2, { lapDistPct: 0.455 }),
  car(HERO, 'Jordan Hayes', 3),
  car(22, 'Tom Becker', 4, { lapDistPct: 0.42 }),
  car(40, 'Sam Okafor', 5, { lapDistPct: 0.7, status: 'stopped' }),
  car(55, 'Lena Fischer', 6, { lapDistPct: 0.2, status: 'pit', onPitRoad: true, pitStops: 1 }),
];

export const RACE: RaceState = {
  session: {
    sessionId: SESSION_KEY,
    trackName: 'Circuit de Spa-Francorchamps',
    trackLengthMeters: 7004,
    sessionType: 'Race',
    sessionPhase: 'Racing',
    lapsTotal: 30,
    lapsRemaining: 18,
    timeRemaining: null,
    flags: 0x0004,
    weather: { tempCelsius: 21, humidity: 0.55, windSpeedMs: 2.4, skies: 'Partly cloudy' },
    sessionStartWallClock: NOW - 1_620_000,
    playerCarIdx: HERO,
  },
  field: Object.fromEntries(CARS.map((c) => [c.carIdx, c])),
  hero: {
    ...CARS[2],
    fuelLevel: 42.1,
    fuelUsePerHour: 96,
    brake: 0,
    throttle: 1,
    latAccel: 0.2,
    longAccel: 0.4,
    speed: 67.1,
    gear: 5,
    waterTemp: 84,
    oilTemp: 96,
    incidentCount: 2,
    lapDeltaToBest: 0.312,
    lapCurrentTime: 59.4,
  },
  signals: {
    activeBattles: [],
    gaps: [
      {
        leadCarIdx: 31,
        trailCarIdx: HERO,
        gapSeconds: 1.4,
        closingRate: 0.2,
        lapsToContact: 7,
        battleStatus: 'open',
      },
      {
        leadCarIdx: HERO,
        trailCarIdx: 22,
        gapSeconds: 0.8,
        closingRate: 0.15,
        lapsToContact: 5,
        battleStatus: 'open',
      },
    ],
    pitWindowOpen: false,
  },
};

const LAPS: LapRecord[] = [7, 8, 9, 10, 11].map((lap, i) => ({
  sessionKey: SESSION_KEY,
  lap,
  lapTime: [138.6, 138.2, 137.9, 138.4, 138.4][i],
  fuelStart: 57 - i * 3.1,
  fuelEnd: 53.9 - i * 3.1,
  fuelUsed: 3.1,
  validForFuel: true,
  validForPace: true,
  exclusions: [],
  completedAt: NOW - (11 - lap) * 138_000,
}));

const STRATEGY: StrategySnapshot = {
  sessionKey: SESSION_KEY,
  computedAt: NOW,
  liveAgeMs: 180,
  sessionAgeMs: 60,
  onPitRoad: false,
  currentLap: 12,
  laps: LAPS,
  lapStats: { last: 138.4, best: 137.9, average: 138.3, trendPerLap: -0.05, validCount: 5 },
  fuel: {
    source: 'live',
    perLapSource: 'measured',
    anchor: { kind: 'reading', lap: 11, litres: 42.1 },
    level: 42.1,
    tankCapacity: 100,
    perLapLast: 3.1,
    perLapAverage: 3.1,
    lapsOfFuel: 13.6,
    raceLapsRemaining: 18,
    raceLapsEstimated: false,
    confidence: 'high',
    validLaps: 5,
  },
  pit: {
    recommendation: {
      fuelNeeded: 57.4,
      suggestedAdd: 15.3,
      canFinishWithoutStop: false,
      marginLaps: -4.4,
      needsAdditionalStops: false,
      safetyMarginLaps: 0.5,
      assumptions: [
        'Fuel per lap 3.10 L \u2014 average of the last 5 green-flag lap(s)',
        '18 laps left (from the session)',
        'Safety margin 0.5 lap(s) of fuel',
      ],
      missing: [],
    },
    service: {
      pitSvFuel: 16,
      tiresRequested: { lf: true, rf: true, lr: true, rr: true },
      fuelFill: true,
      fastRepair: false,
      windshieldTearoff: false,
      repairLeft: 0,
      optRepairLeft: 0,
    },
    lastStop: null,
  },
};

const event = (
  type: EventType,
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

/** Newest first, as the server replies. */
export const EVENTS: RaceEvent[] = [
  event('competitor:status_change', 12, { carIdx: 40, from: 'racing', to: 'stopped' }),
  event('competitor:pit_entry', 11, { carIdx: 55 }),
  event('gap:battle', 10, { leadCarIdx: HERO, trailCarIdx: 22, gapSeconds: 0.9 }),
  event('session:flag_green', 1, {}),
];

export const FUEL_SETTINGS = {
  carName: samples.live.session!.carName,
  trackName: samples.live.session!.trackName,
  fuelPerLap: null,
  stopFill: null,
  lapTime: null,
};

export const DASHBOARD: DashboardDTO = {
  ...samples.live,
  strategy: STRATEGY,
  session: {
    ...samples.live.session!,
    key: SESSION_KEY,
    driverName: 'Jordan Hayes',
    playerCarIdx: HERO,
  },
};
