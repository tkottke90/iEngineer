import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { detail, group, MEMBER_CAN } from '@/testing/schedules';
import type { PositionAnswer } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from './schedule-setup.model';

const api = (over: Partial<ScheduleSetupApi> = {}): ScheduleSetupApi => ({
  getSchedule: vi.fn().mockResolvedValue(detail()),
  updateSchedule: vi.fn(),
  setScheduleStatus: vi.fn(),
  removeScheduleMember: vi.fn(),
  copySchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  listScheduleChanges: vi.fn().mockResolvedValue({ groups: [group('2')], next: null }),
  setSchedulePosition: vi.fn(),
  updateMyScheduleSettings: vi.fn(),
  ...over,
});

const refused = new ApiError(400, 'Bad request', 'invalid', 'Stint length must be 5 to 360');

describe('ScheduleSetup', () => {
  it('loads the schedule and its newest changes', async () => {
    const setup = new ScheduleSetup(4, api());
    await setup.load();
    expect(setup.status.value).toBe('ready');
    expect(setup.detail.value?.name).toBe('Daytona 24');
    expect(setup.groups.value.map((g) => g.id)).toEqual(['2']);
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
      .mockResolvedValue({ groups: [group('3'), group('2')], next: null });
    const updateSchedule = vi.fn().mockResolvedValue(detail({ stintMin: 60 }));
    const setup = new ScheduleSetup(4, api({ updateSchedule, listScheduleChanges }));
    await setup.load();
    const outcome = await setup.save({ stintMin: 60 });
    expect(outcome.ok).toBe(true);
    expect(updateSchedule).toHaveBeenCalledWith(4, { stintMin: 60 });
    expect(setup.detail.value?.stintMin).toBe(60);
    expect(setup.groups.value.map((g) => g.id)).toEqual(['3', '2']);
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
      .mockResolvedValueOnce({ groups: [group('9')], next: '9' })
      .mockResolvedValueOnce({ groups: [group('8')], next: null });
    const setup = new ScheduleSetup(4, api({ listScheduleChanges }));
    await setup.load();
    expect(setup.hasMoreChanges.value).toBe(true);
    await setup.loadMoreChanges();
    expect(listScheduleChanges).toHaveBeenLastCalledWith(4, { before: '9' });
    expect(setup.groups.value.map((g) => g.id)).toEqual(['9', '8']);
    expect(setup.hasMoreChanges.value).toBe(false);
  });

  describe('positions', () => {
    /** A promise the test resolves or rejects by hand. */
    function deferred<T>() {
      let resolve!: (v: T) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    it('shows a tap at once and then the server’s answer', async () => {
      const answer = deferred<PositionAnswer>();
      const setSchedulePosition = vi.fn().mockReturnValue(answer.promise);
      const setup = new ScheduleSetup(4, api({ setSchedulePosition }));
      await setup.load();

      const done = setup.setPosition(2, 'driver', 1);
      expect(setup.positions.value).toEqual([{ slotNo: 2, role: 'driver', userId: 1 }]);
      expect(setSchedulePosition).toHaveBeenCalledWith(4, 2, 'driver', 1);

      answer.resolve({
        positions: [
          { slotNo: 1, role: 'spotter', userId: 2 },
          { slotNo: 2, role: 'driver', userId: 1 },
        ],
        replaced: null,
      });
      await done;
      expect(setup.positions.value).toEqual([
        { slotNo: 1, role: 'spotter', userId: 2 },
        { slotNo: 2, role: 'driver', userId: 1 },
      ]);
    });

    it('puts a refused tap back and says why', async () => {
      const setSchedulePosition = vi
        .fn()
        .mockRejectedValue(
          new ApiError(409, 'Conflict', 'read_only', 'This schedule is completed'),
        );
      const setup = new ScheduleSetup(
        4,
        api({
          getSchedule: vi
            .fn()
            .mockResolvedValue(detail({ positions: [{ slotNo: 1, role: 'driver', userId: 2 }] })),
          setSchedulePosition,
        }),
      );
      await setup.load();
      const outcome = await setup.setPosition(1, 'driver', null);
      expect(outcome.ok).toBe(false);
      expect(setup.positions.value).toEqual([{ slotNo: 1, role: 'driver', userId: 2 }]);
      expect(setup.positionError.value).toBe('This schedule is completed');
    });

    it('does not let a slow answer undo a newer tap', async () => {
      const first = deferred<PositionAnswer>();
      const second = deferred<PositionAnswer>();
      const setSchedulePosition = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const setup = new ScheduleSetup(4, api({ setSchedulePosition }));
      await setup.load();

      const a = setup.setPosition(1, 'driver', 1);
      const b = setup.setPosition(2, 'driver', 2);
      second.resolve({
        positions: [
          { slotNo: 1, role: 'driver', userId: 1 },
          { slotNo: 2, role: 'driver', userId: 2 },
        ],
        replaced: null,
      });
      await b;
      // The first answer was written before the second tap reached the server.
      first.resolve({ positions: [{ slotNo: 1, role: 'driver', userId: 1 }], replaced: null });
      await a;
      expect(setup.positions.value).toEqual([
        { slotNo: 1, role: 'driver', userId: 1 },
        { slotNo: 2, role: 'driver', userId: 2 },
      ]);
    });

    it('keeps a second tap on the same position over the first one’s answer', async () => {
      const first = deferred<PositionAnswer>();
      const second = deferred<PositionAnswer>();
      const setSchedulePosition = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const setup = new ScheduleSetup(4, api({ setSchedulePosition }));
      await setup.load();

      const a = setup.setPosition(1, 'driver', 1);
      const b = setup.setPosition(1, 'driver', null);
      first.resolve({ positions: [{ slotNo: 1, role: 'driver', userId: 1 }], replaced: null });
      await a;
      expect(setup.positions.value).toEqual([]);
      second.resolve({ positions: [], replaced: null });
      await b;
      expect(setup.positions.value).toEqual([]);
    });

    it('names who a tap replaced, until dismissed', async () => {
      const setSchedulePosition = vi.fn().mockResolvedValue({
        positions: [{ slotNo: 3, role: 'spotter', userId: 1 }],
        replaced: 2,
      });
      const setup = new ScheduleSetup(4, api({ setSchedulePosition }));
      await setup.load();
      await setup.setPosition(3, 'spotter', 1);
      expect(setup.replaced.value).toEqual({ slotNo: 3, role: 'spotter', userId: 2 });
      setup.dismissReplaced();
      expect(setup.replaced.value).toBe(null);
    });

    it('checks the plan as names go in', async () => {
      const setSchedulePosition = vi.fn().mockReturnValue(new Promise(() => {}));
      const setup = new ScheduleSetup(
        4,
        api({ getSchedule: vi.fn().mockResolvedValue(detail({ maxStintsInRow: 1 })) }),
      );
      await setup.load();
      expect(setup.check.value?.openPositions).toBe(6);
      const tapping = new ScheduleSetup(
        4,
        api({
          getSchedule: vi.fn().mockResolvedValue(detail({ maxStintsInRow: 1 })),
          setSchedulePosition,
        }),
      );
      await tapping.load();
      void tapping.setPosition(1, 'driver', 1);
      void tapping.setPosition(2, 'driver', 1);
      expect(tapping.check.value?.openPositions).toBe(4);
      expect(tapping.check.value?.warnings.map((w) => w.rule)).toEqual(['maxStintsInRow']);
    });

    it('saves the caller’s own settings and takes the answer', async () => {
      const updateMyScheduleSettings = vi.fn().mockResolvedValue(detail({ name: 'Saved' }));
      const setup = new ScheduleSetup(4, api({ updateMyScheduleSettings }));
      await setup.load();
      const outcome = await setup.saveMine({ alertLeadMin: 15 });
      expect(outcome.ok).toBe(true);
      expect(updateMyScheduleSettings).toHaveBeenCalledWith(4, { alertLeadMin: 15 });
      expect(setup.detail.value?.name).toBe('Saved');
    });
  });

  describe('live updates', () => {
    /** Signals the test fires by hand. */
    function signals() {
      let listener: ((lastGroupId: string | null) => void) | null = null;
      const stop = vi.fn();
      return {
        subscribe: vi.fn((_id: number, l: (lastGroupId: string | null) => void) => {
          listener = l;
          return stop;
        }),
        fire: (lastGroupId: string | null) => listener?.(lastGroupId),
        stop,
      };
    }

    it('fetches the schedule and only the newer history when a change arrives', async () => {
      const live = signals();
      const listScheduleChanges = vi
        .fn()
        .mockResolvedValueOnce({ groups: [group('7')], next: null })
        .mockResolvedValueOnce({ groups: [group('9'), group('8')], next: null });
      const getSchedule = vi
        .fn()
        .mockResolvedValueOnce(detail())
        .mockResolvedValueOnce(detail({ lastGroupId: '9', name: 'Spa 24' }));
      const setup = new ScheduleSetup(4, api({ getSchedule, listScheduleChanges }), live);
      await setup.load();
      const stop = setup.watch();
      expect(live.subscribe.mock.calls[0][0]).toBe(4);

      live.fire('9');
      await vi.waitFor(() => expect(setup.groups.value.map((g) => g.id)).toEqual(['9', '8', '7']));
      expect(listScheduleChanges).toHaveBeenLastCalledWith(4, { after: '7' });
      expect(setup.detail.value?.name).toBe('Spa 24');
      stop();
      expect(live.stop).toHaveBeenCalled();
    });

    it('does not fetch for a change it already has', async () => {
      const live = signals();
      const getSchedule = vi.fn().mockResolvedValue(detail());
      const setup = new ScheduleSetup(4, api({ getSchedule }), live);
      await setup.load();
      setup.watch();
      live.fire('7');
      expect(getSchedule).toHaveBeenCalledTimes(1);
    });

    it('queues exactly one more fetch for changes that arrive during one', async () => {
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const getSchedule = vi
        .fn()
        .mockResolvedValueOnce(detail())
        .mockImplementationOnce(async () => {
          await held;
          return detail({ lastGroupId: '8' });
        })
        .mockResolvedValue(detail({ lastGroupId: '10' }));
      const setup = new ScheduleSetup(4, api({ getSchedule }), signals());
      await setup.load();
      const first = setup.refresh();
      void setup.refresh();
      void setup.refresh();
      release();
      await first;
      expect(getSchedule).toHaveBeenCalledTimes(3);
      expect(setup.detail.value?.lastGroupId).toBe('10');
    });

    it('starts the history again when more changed than one page holds', async () => {
      const listScheduleChanges = vi
        .fn()
        .mockResolvedValueOnce({ groups: [group('7')], next: null })
        .mockResolvedValueOnce({ groups: [group('90'), group('89')], next: '89' });
      const setup = new ScheduleSetup(4, api({ listScheduleChanges }), signals());
      await setup.load();
      await setup.refresh();
      expect(setup.groups.value.map((g) => g.id)).toEqual(['90', '89']);
      expect(setup.hasMoreChanges.value).toBe(true);
    });

    it('keeps an unanswered tap over the fetched positions', async () => {
      const setup = new ScheduleSetup(
        4,
        api({ setSchedulePosition: vi.fn().mockReturnValue(new Promise(() => {})) }),
        signals(),
      );
      await setup.load();
      void setup.setPosition(2, 'driver', 1);
      await setup.refresh();
      expect(setup.positions.value).toEqual([{ slotNo: 2, role: 'driver', userId: 1 }]);
    });

    it('says so when the schedule is gone', async () => {
      const getSchedule = vi
        .fn()
        .mockResolvedValueOnce(detail())
        .mockRejectedValue(new ApiError(404, 'Not found', 'not_found'));
      const setup = new ScheduleSetup(4, api({ getSchedule }), signals());
      await setup.load();
      await setup.refresh();
      expect(setup.status.value).toBe('error');
      expect(setup.error.value).toBe('That schedule no longer exists');
    });
  });
});
