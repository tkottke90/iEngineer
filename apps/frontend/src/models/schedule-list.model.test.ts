import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { listItem } from '@/testing/schedules';
import { ScheduleList, scheduleError, type ScheduleListApi } from './schedule-list.model';

const api = (over: Partial<ScheduleListApi> = {}): ScheduleListApi => ({
  listSchedules: vi.fn().mockResolvedValue([]),
  createSchedule: vi.fn(),
  copySchedule: vi.fn(),
  ...over,
});

describe('ScheduleList', () => {
  it('loads the list', async () => {
    const list = new ScheduleList(api({ listSchedules: vi.fn().mockResolvedValue([listItem()]) }));
    await list.load();
    expect(list.status.value).toBe('ready');
    expect(list.items.value).toHaveLength(1);
  });

  it('keeps the schedules shown when a reload fails, and says why', async () => {
    const listSchedules = vi
      .fn()
      .mockResolvedValueOnce([listItem()])
      .mockRejectedValue(new Error('x'));
    const list = new ScheduleList(api({ listSchedules }));
    await list.load();
    await list.load();
    expect(list.status.value).toBe('error');
    expect(list.error.value).toBe("Couldn't reach the server");
    expect(list.items.value).toHaveLength(1);
  });

  it('shows a new Draft first, with what to do next', async () => {
    const live = listItem({ id: 1, status: 'live' });
    const fresh = listItem({ id: 2, status: 'draft' });
    const list = new ScheduleList(
      api({
        listSchedules: vi.fn().mockResolvedValue([live, fresh]),
        createSchedule: vi.fn().mockResolvedValue({ id: 2 }),
      }),
    );
    const outcome = await list.create();
    expect(outcome.ok).toBe(true);
    expect(list.items.value.map((i) => i.id)).toEqual([2, 1]);
    expect(list.notice.value?.title).toBe('Created a Draft.');

    list.dismiss();
    expect(list.items.value.map((i) => i.id)).toEqual([1, 2]);
  });

  it('copies and says what came across', async () => {
    const copySchedule = vi.fn().mockResolvedValue({ id: 3 });
    const list = new ScheduleList(api({ copySchedule }));
    await list.copy({ id: 1, name: 'Spa 24' });
    expect(copySchedule).toHaveBeenCalledWith(1);
    expect(list.notice.value).toMatchObject({ id: 3, title: 'Copied "Spa 24" as a Draft.' });
  });

  it("gives the server's words for a failed action", async () => {
    const list = new ScheduleList(
      api({
        copySchedule: vi
          .fn()
          .mockRejectedValue(new ApiError(403, 'Forbidden', 'forbidden', 'Only the owner can')),
      }),
    );
    expect(await list.copy({ id: 1, name: 'x' })).toEqual({
      ok: false,
      message: 'Only the owner can',
    });
    expect(list.notice.value).toBe(null);
  });

  it('words a missing schedule and an unreachable server', () => {
    expect(scheduleError(new ApiError(404, 'Not found'))).toBe('That schedule no longer exists');
    expect(scheduleError(new TypeError('fetch failed'))).toBe("Couldn't reach the server");
  });
});
