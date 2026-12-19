import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { detail, MEMBER_CAN } from '@/testing/schedules';
import { ScheduleSetup, type ScheduleSetupApi } from './schedule-setup.model';

const change = (id: string) => ({
  id,
  at: '2026-12-18T10:00:00Z',
  by: 'Tom',
  scope: 'setup' as const,
  kind: 'setting' as const,
  target: 'stintMin',
  before: 55,
  after: 60,
});

const api = (over: Partial<ScheduleSetupApi> = {}): ScheduleSetupApi => ({
  getSchedule: vi.fn().mockResolvedValue(detail()),
  updateSchedule: vi.fn(),
  setScheduleStatus: vi.fn(),
  removeScheduleMember: vi.fn(),
  copySchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  listScheduleChanges: vi.fn().mockResolvedValue({ changes: [change('2')], next: null }),
  ...over,
});

const refused = new ApiError(400, 'Bad request', 'invalid', 'Stint length must be 5 to 360');

describe('ScheduleSetup', () => {
  it('loads the schedule and its newest changes', async () => {
    const setup = new ScheduleSetup(4, api());
    await setup.load();
    expect(setup.status.value).toBe('ready');
    expect(setup.detail.value?.name).toBe('Daytona 24');
    expect(setup.changes.value.map((c) => c.id)).toEqual(['2']);
    expect(setup.editable.value).toBe(true);
  });

  it('is read-only for an invited driver', async () => {
    const setup = new ScheduleSetup(
      4,
      api({ getSchedule: vi.fn().mockResolvedValue(detail({ can: MEMBER_CAN })) }),
    );
    await setup.load();
    expect(setup.editable.value).toBe(false);
  });

  it('says why the schedule could not load', async () => {
    const setup = new ScheduleSetup(
      4,
      api({ getSchedule: vi.fn().mockRejectedValue(new ApiError(404, 'Not found', 'not_found')) }),
    );
    await setup.load();
    expect(setup.status.value).toBe('error');
    expect(setup.error.value).toBe('That schedule no longer exists');
  });

  it('takes the saved schedule and the new history after a save', async () => {
    const listScheduleChanges = vi
      .fn()
      .mockResolvedValue({ changes: [change('3'), change('2')], next: null });
    const updateSchedule = vi.fn().mockResolvedValue(detail({ stintMin: 60 }));
    const setup = new ScheduleSetup(4, api({ updateSchedule, listScheduleChanges }));
    await setup.load();
    const outcome = await setup.save({ stintMin: 60 });
    expect(outcome.ok).toBe(true);
    expect(updateSchedule).toHaveBeenCalledWith(4, { stintMin: 60 });
    expect(setup.detail.value?.stintMin).toBe(60);
    expect(setup.changes.value.map((c) => c.id)).toEqual(['3', '2']);
  });

  it('keeps the saved value after a refused save and puts the reason on that field', async () => {
    const setup = new ScheduleSetup(4, api({ updateSchedule: vi.fn().mockRejectedValue(refused) }));
    await setup.load();
    await setup.save({ stintMin: 2 });
    expect(setup.detail.value?.stintMin).toBe(120);
    expect(setup.fieldErrors.value).toEqual({ stintMin: 'Stint length must be 5 to 360' });
    expect(setup.failures.value).toEqual({ stintMin: 1 });
  });

  it('clears a field’s error once it saves', async () => {
    const updateSchedule = vi.fn().mockRejectedValueOnce(refused).mockResolvedValue(detail());
    const setup = new ScheduleSetup(4, api({ updateSchedule }));
    await setup.load();
    await setup.save({ stintMin: 2 });
    await setup.save({ stintMin: 60 });
    expect(setup.fieldErrors.value).toEqual({});
  });

  it('applies a status change and a removal from the server’s answer', async () => {
    const setScheduleStatus = vi.fn().mockResolvedValue(detail({ status: 'signup_open' }));
    const removeScheduleMember = vi.fn().mockResolvedValue(detail({ members: [] }));
    const setup = new ScheduleSetup(4, api({ setScheduleStatus, removeScheduleMember }));
    await setup.load();
    await setup.setStatus('signup_open');
    expect(setup.detail.value?.status).toBe('signup_open');
    await setup.removeMember(2);
    expect(removeScheduleMember).toHaveBeenCalledWith(4, 2);
    expect(setup.detail.value?.members).toEqual([]);
  });

  it('pages back through the history', async () => {
    const listScheduleChanges = vi
      .fn()
      .mockResolvedValueOnce({ changes: [change('9')], next: '9' })
      .mockResolvedValueOnce({ changes: [change('8')], next: null });
    const setup = new ScheduleSetup(4, api({ listScheduleChanges }));
    await setup.load();
    expect(setup.hasMoreChanges.value).toBe(true);
    await setup.loadMoreChanges();
    expect(listScheduleChanges).toHaveBeenLastCalledWith(4, '9');
    expect(setup.changes.value.map((c) => c.id)).toEqual(['9', '8']);
    expect(setup.hasMoreChanges.value).toBe(false);
  });
});
