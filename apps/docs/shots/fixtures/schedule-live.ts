/** A 6-hour race two and a half hours in: two slots driven, the third running. */
import type {
  ActualDriver,
  ActualIncident,
  ActualPeriod,
  ActualStop,
  ForecastSlot,
  ScheduleActuals,
  ScheduleDetail,
  ScheduleForecast,
  SchedulePosition,
} from '@iracing-engineer/types';
import { detail, group, member, NO_LINK } from '../../../frontend/src/testing/schedules';
import { NOW, raceApi, raceChannels, SCOPE } from './race-control';

const HOUR = 3_600_000;
const START = NOW - 2.5 * HOUR;
/** `hours` and `minutes` into the race. */
const at = (hours: number, minutes = 0) =>
  new Date(START + hours * HOUR + minutes * 60_000).toISOString();

const PEOPLE = [
  { userId: 1, name: 'Jordan Hayes', colour: '#60a5fa' },
  { userId: 2, name: 'Alex Moreau', colour: '#fb923c' },
  { userId: 3, name: 'Priya Natarajan', colour: '#86efac' },
];
const DRIVERS = [2, 3, 1, 2, 3, 1];
const SPOTTERS = [1, 2, 3, 1, 2, 3];

export const DETAIL: ScheduleDetail = detail({
  id: 4,
  name: 'Spa 6 Hours',
  event: 'Circuit de Spa-Francorchamps, GT3',
  status: 'live',
  startsAt: at(0),
  durationMin: 360,
  stintMin: 60,
  lockedThrough: 3,
  lapTimeMs: 138_000,
  you: 1,
  members: PEOPLE.map((p) =>
    member({ ...p, owner: p.userId === 1, joinedAt: at(-200), availabilitySet: true }),
  ),
  positions: DRIVERS.flatMap((userId, i): SchedulePosition[] => [
    { slotNo: i + 1, role: 'driver', userId },
    { slotNo: i + 1, role: 'spotter', userId: SPOTTERS[i] },
  ]),
  link: {
    ...NO_LINK,
    state: 'linked',
    sessionBase: '9001',
    carIdx: 7,
    car: { number: '7', team: 'Hayes Racing' },
    session: { key: '9001:2', track: 'Circuit de Spa-Francorchamps', type: 'Race', running: true },
  },
  lastEdit: { by: 'Alex Moreau', at: at(-20) },
});

const who = (userId: number): ActualDriver => ({
  userId,
  name: PEOPLE.find((p) => p.userId === userId)!.name,
});

const period = (slotNo: number, from: string, to: string | null, laps: number): ActualPeriod => ({
  slotNo,
  driver: who(DRIVERS[slotNo - 1]),
  startedAt: from,
  endedAt: to,
  laps,
  stintNos: [slotNo],
  running: to === null,
  affectedByGap: false,
  spotter: { driver: who(SPOTTERS[slotNo - 1]), manual: null },
  manual: {},
  stints: [{ no: slotNo, startedAt: from, endedAt: to, manual: {} }],
});

/** The car in the pits now, under repair: what makes a driver change in the garage an option. */
const REPAIR_STOP: ActualStop = {
  lap: 61,
  enteredAt: at(2, 20),
  exitedAt: null,
  durationS: 600,
  kind: 'repair',
  repair: { certainty: 'confirmed', leftS: 240, optLeftS: 0 },
  change: null,
  manual: null,
};

/** The forecast's slots: each boundary after the running one moved by `late` minutes. */
const slots = (late: number): ForecastSlot[] =>
  DRIVERS.map((userId, i) => {
    const slotNo = i + 1;
    const shift = i >= 3 ? late : 0;
    const endShift = i >= 2 ? late : 0;
    return {
      slotNo,
      state: i < 2 ? 'done' : i === 2 ? 'running' : 'ahead',
      driverId: userId,
      spotterId: SPOTTERS[i],
      plannedStart: at(i),
      start: at(i, shift),
      end: i === 5 ? at(6) : at(i + 1, endShift),
      diffMin: shift,
    };
  });

const INCIDENT: ActualIncident = {
  startedAt: at(2, 12),
  endedAt: null,
  costS: 14 * 60,
  trigger: 'tow',
  stint: { no: 3, minutesIn: 12, lap: 58 },
  tow: { durationS: 95, confirmed: true },
  repair: { stopEnteredAt: at(2, 15), durationS: 660, leftS: 640 },
  expectedBackAt: at(2, 34),
};

function actuals(incidents: ActualIncident[]): ScheduleActuals {
  return {
    session: '9001:2',
    currentDriver: who(1),
    periods: [period(1, at(0), at(1), 26), period(2, at(1), at(2), 26), period(3, at(2), null, 11)],
    stops: incidents.length ? [REPAIR_STOP] : [],
    incidents,
    gaps: [],
    lapsByDriver: [
      { driver: who(2), laps: 26 },
      { driver: who(3), laps: 26 },
      { driver: who(1), laps: 11 },
    ],
  };
}

function forecast(late: number, incidents: ActualIncident[]): ScheduleForecast {
  return {
    basis: 'race',
    raceStart: at(0),
    raceEnd: { at: at(6), source: 'session' },
    lapTime: { workingMs: 138_300, source: 'observed', averageMs: 138_300 },
    projectedLaps: late ? 148 : 154,
    slots: slots(late),
    nextTurn: { driverId: 2, slotNo: 4, start: at(3, late) },
    members: [
      { userId: 1, nextDrive: at(5, late), nextSpot: at(3, late) },
      { userId: 2, nextDrive: at(3, late), nextSpot: at(4, late) },
      { userId: 3, nextDrive: at(4, late), nextSpot: at(5, late) },
    ],
    plan: {
      state: late ? 'off' : 'on',
      since: late ? at(2, 27) : null,
      driftMin: late,
      thresholdMin: 10,
      running: late ? { costS: 14 * 60, ofThreshold: 1.4 } : null,
      slackMin: 0,
      incidents: incidents.map((i) => ({
        startedAt: i.startedAt,
        costS: i.costS,
        slackUsedMin: 0,
        lapsLost: 6,
      })),
    },
    fairShare: {
      value: late ? 37 : 39,
      driverCount: 3,
      standIn: true,
      drivers: PEOPLE.map((p, i) => ({
        userId: p.userId,
        name: p.name,
        lapsNow: [11, 26, 26][i],
        projected: [late ? 45 : 51, 52, late ? 48 : 52][i],
        needed: [28, 13, 13][i],
        availableH: 3.5,
        optedOut: false,
      })),
    },
  } as ScheduleForecast;
}

/** Everything a Schedule view shot needs, on plan or `late` minutes behind after a tow. */
export function scheduleShot(late: number) {
  const incidents = late ? [INCIDENT] : [];
  return {
    api: {
      ...raceApi(),
      '/api/v1/schedules/4': DETAIL,
      '/api/v1/schedules/4/changes': {
        groups: [group('g1', { by: 'Alex Moreau', at: at(-20) })],
        next: null,
      },
      '/api/v1/schedules/4/actuals': actuals(incidents),
      '/api/v1/schedules/4/forecast': forecast(late, incidents),
      '/api/v1/schedules/4/alerts': {
        channel: null,
        off: 'completed',
        postError: null,
        unlinked: [],
        alerts: [],
        buttons: 'ok',
      },
    },
    channels: { ...raceChannels(), schedule: { id: 4, lastGroupId: DETAIL.lastGroupId } },
    scope: {
      ...SCOPE,
      schedules: [{ id: 4, name: DETAIL.name }],
      scheduleId: 4,
    },
  };
}
