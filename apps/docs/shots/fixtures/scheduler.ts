import {
  botStatus,
  channel,
  CHANNEL_ID,
  guild,
  GUILD_ID,
} from '../../../frontend/src/testing/discord';
/** The Scheduler pages' answers: an 8-hour race being planned, and the same team's 6-hour race under way. */
import type {
  ScheduleChange,
  ScheduleChangeGroup,
  ScheduleDetail,
  ScheduleDetailMember,
  ScheduleListItem,
} from '@iracing-engineer/types';
import { samples } from '../../../frontend/src/dashboard/samples';
import { group, listItem, MEMBER_CAN } from '../../../frontend/src/testing/schedules';
import { APP_SHELL } from './app';
import { NOW, SCHEDULE } from './schedule';
import { DETAIL as LIVE } from './schedule-live';

export { NOW, SCHEDULE };

/** Hours a member marked, counted from the race start and keyed by the UTC hour, as the server stores them. */
const hours = (level: 'hard' | 'soft', ...from: number[]) =>
  Object.fromEntries(
    from.map((h) => [
      new Date(Date.parse(SCHEDULE.startsAt!) + h * 3_600_000).toISOString(),
      level,
    ]),
  );

const SETTINGS: Partial<ScheduleDetailMember>[] = [
  {
    availability: { ...hours('hard', 6, 7), ...hours('soft', 5) },
    preferredHours: [8, 9, 10],
    timeZone: 'America/New_York',
    targetStints: 3,
    preferencesSet: true,
  },
  { availability: hours('hard', 0, 1), preferencesSet: true },
  { availability: hours('soft', 2) },
  { availabilitySet: false, preferencesSet: false },
];

/** The planner of `schedule.ts`, with each member's hours and wishes, and one broken rule. */
export const PLANNING: ScheduleDetail = {
  ...SCHEDULE,
  maxStintsInRow: 2,
  minRestMin: 60,
  members: SCHEDULE.members.map((m, i) => ({ ...m, ...SETTINGS[i] })),
};

/** What an invited driver sees of it. */
export const AS_MEMBER: ScheduleDetail = { ...PLANNING, you: 2, can: MEMBER_CAN };

/** Nobody can drive the first hour. */
export const IMPOSSIBLE: ScheduleDetail = {
  ...PLANNING,
  positions: [],
  members: PLANNING.members.map((m) => ({ ...m, availability: hours('hard', 0) })),
};

const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const position = (slot: number, before: number | null, after: number | null): ScheduleChange => ({
  scope: 'plan',
  kind: 'position',
  target: `position:${slot}:driver`,
  before,
  after,
});

export const CHANGES: ScheduleChangeGroup[] = [
  group('9', {
    by: 'Alex Moreau',
    at: hoursAgo(2),
    scope: 'plan',
    entries: [position(5, null, 1)],
  }),
  group('8', {
    by: 'Priya Natarajan',
    at: hoursAgo(5),
    scope: 'plan',
    entries: [position(3, 2, 3)],
  }),
  group('7', {
    by: 'Jordan Hayes',
    at: hoursAgo(26),
    entries: [{ scope: 'setup', kind: 'setting', target: 'minRestMin', before: null, after: 60 }],
  }),
  group('6', {
    by: 'Jordan Hayes',
    at: hoursAgo(30),
    entries: [
      { scope: 'setup', kind: 'status', target: null, before: 'draft', after: 'signup_open' },
    ],
  }),
];

const roster = PLANNING.members.map(({ userId, name, colour, owner, joinedAt }) => ({
  userId,
  name,
  colour,
  owner,
  joinedAt,
}));

const item = (over: Partial<ScheduleListItem>): ScheduleListItem =>
  listItem({
    roster,
    owner: { userId: 1, name: 'Jordan Hayes' },
    lastEdit: { by: 'Alex Moreau', at: hoursAgo(2) },
    ...over,
  });

export const LIST: ScheduleListItem[] = [
  item({
    id: 6,
    name: 'Spa 6 Hours',
    event: 'Spa, GT3',
    status: 'live',
    startsAt: '2026-12-14T15:30:00.000Z',
    durationMin: 360,
    stintMin: 60,
    slotCount: 6,
    openPositions: 0,
  }),
  item({
    id: 4,
    name: 'Spa 8 Hours',
    event: 'Spa, GT3',
    status: 'signup_open',
    startsAt: '2026-12-26T13:00:00.000Z',
    durationMin: 480,
    stintMin: 60,
    slotCount: 8,
    openPositions: 8,
    warnings: 2,
  }),
  item({
    id: 3,
    name: 'Sebring 12 Hours',
    event: 'Sebring',
    status: 'final',
    startsAt: '2027-01-16T14:00:00.000Z',
    durationMin: 720,
    slotCount: 14,
    openPositions: 0,
  }),
  item({ id: 2, name: 'Daytona 24', status: 'draft', isOwner: false, owner: roster[1]! }),
  item({
    id: 1,
    name: 'Road Atlanta 10 Hours',
    event: 'Road Atlanta',
    status: 'completed',
    startsAt: '2026-11-07T13:00:00.000Z',
    durationMin: 600,
    slotCount: 11,
    openPositions: 0,
  }),
];

const SHELL = { ...APP_SHELL, '/api/v1/dashboard': samples.none };

/** Everything a page of schedule `d` asks for. */
export function scheduleApi(d: ScheduleDetail, extra: Record<string, unknown> = {}) {
  return {
    ...SHELL,
    [`/api/v1/schedules/${d.id}`]: d,
    [`/api/v1/schedules/${d.id}/changes`]: { groups: CHANGES, next: null },
    [`/api/v1/schedules/${d.id}/alerts`]: {
      channel: { guildId: GUILD_ID, channelId: CHANNEL_ID },
      off: null,
      postError: null,
      unlinked: [],
      alerts: [],
      buttons: 'ok',
    },
    '/api/v1/discord/bot': botStatus({ destination: null }),
    '/api/v1/discord/bot/guilds': [guild()],
    [`/api/v1/discord/bot/guilds/${GUILD_ID}/channels`]: [channel()],
    ...extra,
  };
}

export const scheduleChannels = (d: ScheduleDetail) => ({
  dashboard: samples.none,
  schedule: { id: d.id, lastGroupId: d.lastGroupId },
});

export const LIST_API = { ...SHELL, '/api/v1/schedules': LIST };
export const LIST_CHANNELS = { dashboard: samples.none };

/** The live race as its page sees it, linked to the running session. */
export const RUNNING: ScheduleDetail = {
  ...LIVE,
  lockedThrough: 3,
  pins: [5],
  can: {
    ...LIVE.can,
    setStatus: false,
    generate: false,
    regenerate: false,
    link: false,
    goLive: false,
    endRace: true,
  },
};
