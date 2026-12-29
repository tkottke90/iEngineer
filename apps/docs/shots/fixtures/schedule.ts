/** An 8-hour race still taking sign-ups: four drivers, five of eight slots filled. */
import type { ScheduleDetail, SchedulePosition } from '@iracing-engineer/types';
import { detail, member } from '../../../frontend/src/testing/schedules';

export const NOW = Date.UTC(2026, 11, 14, 18, 0, 0);

const MEMBERS = [
  { userId: 1, name: 'Jordan Hayes', colour: '#60a5fa', owner: true },
  { userId: 2, name: 'Alex Moreau', colour: '#fb923c' },
  { userId: 3, name: 'Priya Natarajan', colour: '#86efac' },
  { userId: 4, name: 'Tom Becker', colour: '#e879f9' },
];

const driver = (slotNo: number, userId: number): SchedulePosition => ({
  slotNo,
  role: 'driver',
  userId,
});
const spotter = (slotNo: number, userId: number): SchedulePosition => ({
  slotNo,
  role: 'spotter',
  userId,
});

export const SCHEDULE: ScheduleDetail = detail({
  id: 4,
  name: 'Spa 8 Hours',
  event: 'Circuit de Spa-Francorchamps, GT3',
  status: 'signup_open',
  startsAt: '2026-12-26T13:00:00.000Z',
  durationMin: 480,
  stintMin: 60,
  lapTimeMs: 138_000,
  members: MEMBERS.map((m) =>
    member({ ...m, joinedAt: '2026-12-10T18:00:00Z', availabilitySet: true }),
  ),
  you: 1,
  positions: [
    driver(1, 1),
    driver(2, 2),
    driver(3, 3),
    driver(4, 4),
    driver(5, 1),
    spotter(1, 4),
    spotter(2, 3),
    spotter(3, 1),
  ],
  lastEdit: { by: 'Alex Moreau', at: '2026-12-13T18:00:00Z' },
});
