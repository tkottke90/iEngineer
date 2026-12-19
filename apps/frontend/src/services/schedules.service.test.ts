import { describe, expect, it, vi } from 'vitest';
import {
  copySchedule,
  createSchedule,
  deleteSchedule,
  getSchedule,
  joinSchedule,
  listScheduleChanges,
  listSchedules,
  removeScheduleMember,
  setScheduleStatus,
  updateSchedule,
  type Requester,
} from './schedules.service';

const sender = () =>
  vi.fn().mockResolvedValue({}) as unknown as Requester & ReturnType<typeof vi.fn>;

describe('schedules service', () => {
  it('sends each call to its route', async () => {
    const send = sender();
    await listSchedules(send);
    await createSchedule(send);
    await getSchedule(4, send);
    await updateSchedule(4, { stintMin: 60 }, send);
    await setScheduleStatus(4, 'final', send);
    await copySchedule(4, send);
    await deleteSchedule(4, send);
    await removeScheduleMember(4, 12, send);
    expect(send.mock.calls).toEqual([
      ['GET', '/api/v1/schedules'],
      ['POST', '/api/v1/schedules'],
      ['GET', '/api/v1/schedules/4'],
      ['PATCH', '/api/v1/schedules/4', { stintMin: 60 }],
      ['PUT', '/api/v1/schedules/4/status', { status: 'final' }],
      ['POST', '/api/v1/schedules/4/copy'],
      ['DELETE', '/api/v1/schedules/4'],
      ['DELETE', '/api/v1/schedules/4/members/12'],
    ]);
  });

  it('pages the change log from a cursor', async () => {
    const send = sender();
    await listScheduleChanges(4, null, send);
    await listScheduleChanges(4, '123', send);
    expect(send.mock.calls).toEqual([
      ['GET', '/api/v1/schedules/4/changes'],
      ['GET', '/api/v1/schedules/4/changes?before=123'],
    ]);
  });

  it('encodes the join token', async () => {
    const send = sender();
    await joinSchedule('a/b', send);
    expect(send.mock.calls[0]).toEqual(['POST', '/api/v1/schedules/join/a%2Fb']);
  });
});
