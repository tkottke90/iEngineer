import { effect } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { detail, forecast, group, MEMBER_CAN } from '@/testing/schedules';
import { NO_ACTUALS, type PositionAnswer, type ScheduleChangePage } from '@iracing-engineer/types';
import { mergeGroups, ScheduleSetup, type ScheduleSetupApi } from './schedule-setup.model';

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
  undoScheduleChange: vi.fn(),
  restoreSchedulePositions: vi.fn(),
  applySchedulePlan: vi.fn(),
  replanSchedule: vi.fn(),
  listLinkSessions: vi.fn(),
  linkSchedule: vi.fn(),
  unlinkSchedule: vi.fn(),
  goLiveSchedule: vi.fn(),
  endScheduleRace: vi.fn(),
  getScheduleActuals: vi.fn().mockResolvedValue(NO_ACTUALS),
  getScheduleForecast: vi.fn().mockResolvedValue(forecast()),
  setScheduleCorrection: vi.fn(),
  removeScheduleCorrection: vi.fn(),
  setSchedulePin: vi.fn(),
  getScheduleAlerts: vi.fn(),
  setScheduleChannel: vi.fn(),
  ...over,
});

const refused = new ApiError(400, 'Bad request', 'invalid', 'Stint length must be 5 to 360');

describe('mergeGroups', () => {
  const ids = (groups: { id: string }[]) => groups.map((g) => g.id);

  it('keeps each group once, the incoming copy winning', () => {
    const undone = { groupId: '31', by: 'Ben' };
    const merged = mergeGroups([group('30'), group('29')], [group('30', { undoneBy: undone })]);
    expect(ids(merged)).toEqual(['30', '29']);
    expect(merged[0].undoneBy).toEqual(undone);
  });

  it('orders newest first by number, not by text', () => {
    expect(ids(mergeGroups([group('30'), group('9')], [group('29')]))).toEqual(['30', '29', '9']);
  });

  it('leaves the list as it was with nothing incoming', () => {
    expect(ids(mergeGroups([group('8'), group('7')], []))).toEqual(['8', '7']);
  });
});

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

  it('keeps the saved value after a refused save and says why', async () => {
    const setup = new ScheduleSetup(4, api({ updateSchedule: vi.fn().mockRejectedValue(refused) }));
    await setup.load();
    const outcome = await setup.save({ stintMin: 2 });
    expect(outcome).toMatchObject({ ok: false, message: 'Stint length must be 5 to 360' });
    expect(setup.detail.value?.stintMin).toBe(120);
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
      let onActuals: (() => void) | undefined;
      const stop = vi.fn();
      return {
        subscribe: vi.fn(
          (_id: number, l: (lastGroupId: string | null) => void, actuals?: () => void) => {
            listener = l;
            onActuals = actuals;
            return stop;
          },
        ),
        fire: (lastGroupId: string | null) => listener?.(lastGroupId),
        fireActuals: () => onActuals?.(),
        stop,
      };
    }

    it('fetches the actuals of a linked schedule on load and again when they change', async () => {
      const live = signals();
      const linked = detail({
        link: { ...detail().link, state: 'linked', sessionBase: '9001', carIdx: 7 },
      });
      const getScheduleActuals = vi
        .fn()
        .mockResolvedValueOnce({ ...NO_ACTUALS, session: '9001:2' })
        .mockResolvedValueOnce({ ...NO_ACTUALS, session: '9001:2', gaps: [] });
      const setup = new ScheduleSetup(
        4,
        api({ getSchedule: vi.fn().mockResolvedValue(linked), getScheduleActuals }),
        live,
      );
      await setup.load();
      expect(setup.actuals.value?.session).toBe('9001:2');
      setup.watch();
      live.fireActuals();
      await vi.waitFor(() => expect(getScheduleActuals).toHaveBeenCalledTimes(2));
    });

    it('does not fetch actuals for a schedule with no link', async () => {
      const getScheduleActuals = vi.fn();
      const getScheduleForecast = vi.fn();
      const setup = new ScheduleSetup(
        4,
        api({ getScheduleActuals, getScheduleForecast }),
        signals(),
      );
      await setup.load();
      expect(getScheduleActuals).not.toHaveBeenCalled();
      expect(getScheduleForecast).not.toHaveBeenCalled();
      expect(setup.actuals.value).toBe(null);
      expect(setup.forecast.value).toBe(null);
    });

    describe('the forecast (Docs/Specs/schedule-live-view.md §1)', () => {
      const linked = detail({
        lastGroupId: '7',
        link: { ...detail().link, state: 'linked', sessionBase: '9001', carIdx: 7 },
      });

      it('is fetched with the actuals, and again whenever the race moves', async () => {
        const live = signals();
        const getScheduleForecast = vi.fn().mockResolvedValue(forecast());
        const setup = new ScheduleSetup(
          4,
          api({ getSchedule: vi.fn().mockResolvedValue(linked), getScheduleForecast }),
          live,
        );
        await setup.load();
        expect(setup.forecast.value).toEqual(forecast());
        setup.watch();
        live.fireActuals();
        await vi.waitFor(() => expect(getScheduleForecast).toHaveBeenCalledTimes(2));
      });

      it('is fetched again after a plan change, but not after a refresh that changed nothing', async () => {
        const live = signals();
        const getSchedule = vi.fn().mockResolvedValue(linked);
        const getScheduleForecast = vi.fn().mockResolvedValue(forecast());
        const setup = new ScheduleSetup(4, api({ getSchedule, getScheduleForecast }), live);
        await setup.load();
        await setup.refresh();
        expect(getScheduleForecast).toHaveBeenCalledTimes(1);
        getSchedule.mockResolvedValue({ ...linked, lastGroupId: '8' });
        await setup.refresh();
        await vi.waitFor(() => expect(getScheduleForecast).toHaveBeenCalledTimes(2));
      });

      it('keeps the last forecast when a fetch fails, marked stale until one succeeds', async () => {
        const later = forecast({ projectedLaps: 190 });
        const getScheduleForecast = vi
          .fn()
          .mockResolvedValueOnce(forecast())
          .mockRejectedValueOnce(refused)
          .mockResolvedValueOnce(later);
        const setup = new ScheduleSetup(
          4,
          api({ getSchedule: vi.fn().mockResolvedValue(linked), getScheduleForecast }),
          signals(),
        );
        await setup.load();
        await setup.loadForecast();
        expect(setup.forecast.value).toEqual(forecast());
        expect(setup.forecastStale.value).toBe(true);
        await setup.loadForecast();
        expect(setup.forecast.value).toBe(later);
        expect(setup.forecastStale.value).toBe(false);
      });

      it('runs one fetch at a time: asking during one fetches once more, after it', async () => {
        let answer!: (value: unknown) => void;
        const newer = forecast({ projectedLaps: 190 });
        const getScheduleForecast = vi
          .fn()
          .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
          .mockResolvedValueOnce(newer);
        const setup = new ScheduleSetup(
          4,
          api({ getSchedule: vi.fn().mockResolvedValue(linked), getScheduleForecast }),
          signals(),
        );
        const loading = setup.load();
        await vi.waitFor(() => expect(getScheduleForecast).toHaveBeenCalledTimes(1));
        void setup.loadForecast();
        void setup.loadForecast();
        answer(forecast());
        await loading;
        expect(getScheduleForecast).toHaveBeenCalledTimes(2);
        expect(setup.forecast.value).toBe(newer);
      });

      /** Each actuals and forecast pair a reader saw, as `session/projectedLaps`. */
      const watchPairs = (setup: ScheduleSetup) => {
        const seen: string[] = [];
        const stop = effect(() => {
          seen.push(`${setup.actuals.value?.session}/${setup.forecast.value?.projectedLaps}`);
        });
        return { seen, stop };
      };

      it('lands with its actuals: a reader never sees new actuals with the old forecast', async () => {
        const live = signals();
        const getScheduleActuals = vi
          .fn()
          .mockResolvedValueOnce({ ...NO_ACTUALS, session: 'old' })
          .mockResolvedValueOnce({ ...NO_ACTUALS, session: 'new' });
        const getScheduleForecast = vi
          .fn()
          .mockResolvedValueOnce(forecast({ projectedLaps: 1 }))
          .mockResolvedValueOnce(forecast({ projectedLaps: 2 }));
        const setup = new ScheduleSetup(
          4,
          api({
            getSchedule: vi.fn().mockResolvedValue(linked),
            getScheduleActuals,
            getScheduleForecast,
          }),
          live,
        );
        await setup.load();
        const pairs = watchPairs(setup);
        setup.watch();
        live.fireActuals();
        await vi.waitFor(() => expect(pairs.seen.at(-1)).toBe('new/2'));
        pairs.stop();
        expect(pairs.seen).toEqual(['old/1', 'new/2']);
      });

      it("shows a correction's actuals with the forecast made from them", async () => {
        const corrected = { ...NO_ACTUALS, session: 'corrected' };
        const getScheduleForecast = vi
          .fn()
          .mockResolvedValueOnce(forecast({ projectedLaps: 1 }))
          .mockResolvedValueOnce(forecast({ projectedLaps: 2 }));
        const setup = new ScheduleSetup(
          4,
          api({
            getSchedule: vi.fn().mockResolvedValue(linked),
            getScheduleForecast,
            setScheduleCorrection: vi.fn().mockResolvedValue(corrected),
          }),
          signals(),
        );
        await setup.load();
        const pairs = watchPairs(setup);
        await setup.correct({ target: 'stint', key: '7', field: 'driver', value: 2 });
        pairs.stop();
        expect(pairs.seen).toEqual(['null/1', 'corrected/2']);
      });

      it('is fetched again after a correction', async () => {
        const getScheduleForecast = vi.fn().mockResolvedValue(forecast());
        const setup = new ScheduleSetup(
          4,
          api({
            getSchedule: vi.fn().mockResolvedValue(linked),
            getScheduleForecast,
            setScheduleCorrection: vi.fn().mockResolvedValue(NO_ACTUALS),
          }),
          signals(),
        );
        await setup.load();
        await setup.correct({ target: 'stint', key: '7', field: 'driver', value: 2 });
        expect(getScheduleForecast).toHaveBeenCalledTimes(2);
      });

      it('is fetched again after the caller changes the plan: an applied way to adjust, an undo', async () => {
        const getScheduleForecast = vi.fn().mockResolvedValue(forecast());
        const listScheduleChanges = vi.fn().mockResolvedValue({ groups: [], next: null });
        const replanned = { ...linked, lastGroupId: '8' };
        const replanSchedule = vi.fn().mockResolvedValue(replanned);
        const setup = new ScheduleSetup(
          4,
          api({
            getSchedule: vi.fn().mockResolvedValue(linked),
            getScheduleForecast,
            listScheduleChanges,
            replanSchedule,
            undoScheduleChange: vi.fn().mockResolvedValue(linked),
          }),
          signals(),
        );
        await setup.load();
        const body = { suggestion: 'keep' as const, basedOn: '7', slots: [], positions: [] };
        const outcome = await setup.replan(body);
        expect(replanSchedule).toHaveBeenCalledWith(4, body);
        expect(outcome.ok && outcome.value).toBe(replanned);
        expect(setup.detail.value).toBe(replanned);
        expect(listScheduleChanges).toHaveBeenCalledTimes(2);
        expect(getScheduleForecast).toHaveBeenCalledTimes(2);
        await setup.undo('8');
        expect(getScheduleForecast).toHaveBeenCalledTimes(3);
      });
    });

    it('pins a slot at once, takes the answered schedule, and puts it back when refused', async () => {
      let answer!: (value: unknown) => void;
      const setSchedulePin = vi
        .fn()
        .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
        .mockRejectedValueOnce(refused);
      const setup = new ScheduleSetup(4, api({ setSchedulePin }), signals());
      await setup.load();
      const pinning = setup.setPin(3, true);
      expect(setup.pins.value).toEqual([3]);
      answer(detail({ pins: [3] }));
      expect((await pinning).ok).toBe(true);
      expect(setup.pins.value).toEqual([3]);
      const unpinning = await setup.setPin(3, false);
      expect(unpinning.ok).toBe(false);
      expect(setup.pins.value).toEqual([3]);
      expect(setup.positionError.value).toBe('Stint length must be 5 to 360');
    });

    it('shows the actuals a correction answers and reloads the history, or says why it was refused', async () => {
      const corrected = { ...NO_ACTUALS, session: '9001:2' };
      const listScheduleChanges = vi.fn().mockResolvedValue({ groups: [group('3')], next: null });
      const setScheduleCorrection = vi
        .fn()
        .mockResolvedValueOnce(corrected)
        .mockRejectedValueOnce(refused);
      const removeScheduleCorrection = vi.fn().mockResolvedValue(NO_ACTUALS);
      const setup = new ScheduleSetup(
        4,
        api({ listScheduleChanges, setScheduleCorrection, removeScheduleCorrection }),
        signals(),
      );
      const body = { target: 'stint', key: '7', field: 'driver', value: 2 } as const;
      expect((await setup.correct(body)).ok).toBe(true);
      expect(setScheduleCorrection).toHaveBeenCalledWith(4, body);
      expect(setup.actuals.value).toBe(corrected);
      expect(listScheduleChanges).toHaveBeenCalledTimes(1);
      const failed = await setup.correct(body);
      expect(failed.ok).toBe(false);
      expect(setup.actuals.value).toBe(corrected);
      const { value: _value, ...key } = body;
      await setup.uncorrect(key);
      expect(removeScheduleCorrection).toHaveBeenCalledWith(4, key);
      expect(setup.actuals.value).toBe(NO_ACTUALS);
    });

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

    it('stops cleanly even after the document is gone', async () => {
      const live = signals();
      const setup = new ScheduleSetup(4, api(), live);
      await setup.load();
      const stop = setup.watch();
      vi.stubGlobal('document', undefined);
      try {
        expect(stop).not.toThrow();
      } finally {
        vi.unstubAllGlobals();
      }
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

    it('lists a group once when a tap’s own reload lands during the refresh its push started', async () => {
      const live = signals();
      let reload!: (page: ScheduleChangePage) => void;
      let newer!: (page: ScheduleChangePage) => void;
      const listScheduleChanges = vi.fn(
        (
          _id: number,
          at: { after?: string; before?: string } = {},
        ): Promise<ScheduleChangePage> => {
          if (listScheduleChanges.mock.calls.length === 1) {
            return Promise.resolve({ groups: [group('29')], next: null });
          }
          return new Promise((resolve) => {
            if (at.after === '29') newer = resolve;
            else reload = resolve;
          });
        },
      );
      const setSchedulePosition = vi
        .fn()
        .mockResolvedValue({ positions: [], replaced: null } satisfies PositionAnswer);
      const setup = new ScheduleSetup(4, api({ listScheduleChanges, setSchedulePosition }), live);
      await setup.load();
      setup.watch();

      const tap = setup.setPosition(1, 'driver', 1);
      live.fire('30');
      await vi.waitFor(() => expect(listScheduleChanges).toHaveBeenCalledTimes(3));
      reload({ groups: [group('30'), group('29')], next: null });
      await tap;
      newer({ groups: [group('30')], next: null });
      // Let the refresh in flight finish; calling refresh() here would queue another pass.
      await new Promise((r) => setTimeout(r, 0));
      expect(setup.groups.value.map((g) => g.id)).toEqual(['30', '29']);
    });

    it('lists a group once when Show more lands after a reload already has it', async () => {
      let older!: (page: ScheduleChangePage) => void;
      const listScheduleChanges = vi
        .fn()
        .mockResolvedValueOnce({ groups: [group('9'), group('8')], next: '8' })
        .mockImplementationOnce(() => new Promise((resolve) => (older = resolve)))
        .mockResolvedValueOnce({
          groups: [group('10'), group('9'), group('8'), group('7')],
          next: '7',
        });
      const updateSchedule = vi.fn().mockResolvedValue(detail());
      const setup = new ScheduleSetup(4, api({ listScheduleChanges, updateSchedule }));
      await setup.load();

      const more = setup.loadMoreChanges();
      await setup.save({ stintMin: 60 });
      older({ groups: [group('7'), group('6')], next: null });
      await more;
      expect(setup.groups.value.map((g) => g.id)).toEqual(['10', '9', '8', '7', '6']);
    });
  });

  describe('undo, restore and the S5 notices', () => {
    const quiet = { subscribe: () => () => {} };
    const overwrite = (id: string, byUserId: number, mineId = '7') =>
      group(id, {
        by: byUserId === 2 ? 'Ben' : 'Tom',
        byUserId,
        overwrote: [{ groupId: mineId, userId: 1 }],
      });

    it('undoes and restores through the API, taking the schedule it answers', async () => {
      const undoScheduleChange = vi.fn().mockResolvedValue(detail({ name: 'Undone' }));
      const restoreSchedulePositions = vi.fn().mockResolvedValue(detail({ name: 'Restored' }));
      const setup = new ScheduleSetup(
        4,
        api({ undoScheduleChange, restoreSchedulePositions }),
        quiet,
      );
      await setup.load();
      await setup.undo('9');
      expect(undoScheduleChange).toHaveBeenCalledWith(4, '9');
      expect(setup.detail.value?.name).toBe('Undone');
      await setup.restore('5');
      expect(restoreSchedulePositions).toHaveBeenCalledWith(4, '5');
      expect(setup.detail.value?.name).toBe('Restored');
    });

    it('raises a notice when someone else’s change replaced the caller’s, but not for the caller’s own', async () => {
      const listScheduleChanges = vi
        .fn()
        .mockResolvedValueOnce({ groups: [group('7')], next: null })
        .mockResolvedValueOnce({
          groups: [overwrite('9', 2), overwrite('8', 1), group('7b', { byUserId: 2 })],
          next: null,
        });
      const setup = new ScheduleSetup(4, api({ listScheduleChanges }), quiet);
      await setup.load();
      expect(setup.notices.value).toEqual([]);
      await setup.refresh();
      expect(setup.notices.value.map((n) => n.group.id)).toEqual(['9']);
    });

    it('removes a notice its Undo resolves, and keeps the reason when refused', async () => {
      const listScheduleChanges = vi
        .fn()
        .mockResolvedValueOnce({ groups: [group('7')], next: null })
        .mockResolvedValueOnce({ groups: [overwrite('9', 2), overwrite('10', 2)], next: null })
        .mockResolvedValue({ groups: [], next: null });
      const undoScheduleChange = vi
        .fn()
        .mockResolvedValueOnce(detail())
        .mockRejectedValueOnce(
          new ApiError(409, 'Conflict', 'conflict', 'Ann changed slot 7’s driver after this.'),
        );
      const setup = new ScheduleSetup(4, api({ listScheduleChanges, undoScheduleChange }), quiet);
      await setup.load();
      await setup.refresh();
      await setup.undoFromNotice('9');
      expect(setup.notices.value.map((n) => n.group.id)).toEqual(['10']);
      await setup.undoFromNotice('10');
      expect(setup.notices.value[0].error).toBe('Ann changed slot 7’s driver after this.');
      setup.dismissNotice('10');
      expect(setup.notices.value).toEqual([]);
    });

    it('keeps at most five notices, newest first', async () => {
      const many = Array.from({ length: 7 }, (_, i) => overwrite(String(20 - i), 2));
      const listScheduleChanges = vi
        .fn()
        .mockResolvedValueOnce({ groups: [group('7')], next: null })
        .mockResolvedValueOnce({ groups: many, next: null });
      const setup = new ScheduleSetup(4, api({ listScheduleChanges }), quiet);
      await setup.load();
      await setup.refresh();
      expect(setup.notices.value.map((n) => n.group.id)).toEqual(['20', '19', '18', '17', '16']);
    });
  });
});

describe('ScheduleSetup alerts', () => {
  const status = {
    channel: null,
    off: 'no_channel' as const,
    postError: null,
    unlinked: [],
    alerts: [],
  };

  it('fetches the alert status again when the server says alerts changed', async () => {
    const getScheduleAlerts = vi.fn().mockResolvedValue(status);
    let onAlerts: (() => void) | undefined;
    const setup = new ScheduleSetup(4, api({ getScheduleAlerts }), {
      subscribe: (_id, _changed, _actuals, alerts) => {
        onAlerts = alerts;
        return () => {};
      },
    });
    const stop = setup.watch();

    onAlerts!();
    await vi.waitFor(() => expect(setup.alerts.value).toEqual(status));

    stop();
  });
});
