import { describe, expect, it, vi } from 'vitest';
import {
  copySchedule,
  createSchedule,
  deleteSchedule,
  getSchedule,
  getScheduleActuals,
  getScheduleForecast,
  joinSchedule,
  listScheduleChanges,
  listSchedules,
  replanSchedule,
  removeScheduleMember,
  restoreSchedulePositions,
  setSchedulePosition,
  setScheduleStatus,
  updateMyScheduleSettings,
  undoScheduleChange,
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

  it('sends a position and the caller’s own settings', async () => {
    const send = sender();
    await setSchedulePosition(4, 7, 'spotter', 2, send);
    await setSchedulePosition(4, 7, 'driver', null, send);
    await updateMyScheduleSettings(4, { alertLeadMin: 15 }, send);
    expect(send.mock.calls).toEqual([
      ['PUT', '/api/v1/schedules/4/positions/7/spotter', { userId: 2 }],
      ['PUT', '/api/v1/schedules/4/positions/7/driver', { userId: null }],
      ['PATCH', '/api/v1/schedules/4/me', { alertLeadMin: 15 }],
    ]);
  });

  it('pages the change log from a cursor', async () => {
    const send = sender();
    await listScheduleChanges(4, {}, send);
    await listScheduleChanges(4, { before: '123' }, send);
    await listScheduleChanges(4, { after: '9' }, send);
    expect(send.mock.calls).toEqual([
      ['GET', '/api/v1/schedules/4/changes'],
      ['GET', '/api/v1/schedules/4/changes?before=123'],
      ['GET', '/api/v1/schedules/4/changes?after=9'],
    ]);
  });

  it('undoes a change and restores the positions by group id', async () => {
    const send = sender();
    await undoScheduleChange(4, '17', send);
    await restoreSchedulePositions(4, '12', send);
    expect(send.mock.calls).toEqual([
      ['POST', '/api/v1/schedules/4/undo', { groupId: '17' }],
      ['POST', '/api/v1/schedules/4/restore', { to: '12' }],
    ]);
  });

  it('fetches the race: its actuals and its forecast', async () => {
    const send = sender();
    await getScheduleActuals(4, send);
    await getScheduleForecast(4, send);
    expect(send.mock.calls).toEqual([
      ['GET', '/api/v1/schedules/4/actuals'],
      ['GET', '/api/v1/schedules/4/forecast'],
    ]);
  });

  it('applies a way to adjust', async () => {
    const send = sender();
    const body = { suggestion: 'keep' as const, basedOn: '9', slots: [], positions: [] };
    await replanSchedule(4, body, send);
    expect(send.mock.calls).toEqual([['POST', '/api/v1/schedules/4/replan', body]]);
  });

  it('encodes the join token', async () => {
    const send = sender();
    await joinSchedule('a/b', send);
    expect(send.mock.calls[0]).toEqual(['POST', '/api/v1/schedules/join/a%2Fb']);
  });
});
