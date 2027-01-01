import '@tkottke90/theme-hexagon-tactical';
import {
  NO_ACTUALS,
  type ActualPeriod,
  type ScheduleActuals,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { ApiError } from '@/services/api';
import { detail, forecast, NO_LINK } from '@/testing/schedules';
import { CorrectDrawer, manualText, spotterText } from './correct-drawer';
import { toLocalInput } from './schedule.utils';

const BY = { by: 'Ben', at: '2027-01-23T13:05:00.000Z' };
const LINKED = { ...NO_LINK, state: 'linked' as const, sessionBase: '9001', carIdx: 7 };

const period = (over: Partial<ActualPeriod> = {}): ActualPeriod => ({
  slotNo: 1,
  driver: { userId: 1, name: 'Tom' },
  startedAt: '2027-01-23T12:00:00.000Z',
  endedAt: '2027-01-23T13:00:00.000Z',
  laps: 31,
  stintNos: [4, 5],
  running: false,
  affectedByGap: false,
  spotter: { driver: { userId: 2, name: 'Ben' }, manual: null },
  manual: {},
  stints: [
    {
      no: 4,
      startedAt: '2027-01-23T12:00:00.000Z',
      endedAt: '2027-01-23T12:30:00.000Z',
      manual: {},
    },
    {
      no: 5,
      startedAt: '2027-01-23T12:30:00.000Z',
      endedAt: '2027-01-23T13:00:00.000Z',
      manual: {},
    },
  ],
  ...over,
});

const actuals = (p: ActualPeriod): ScheduleActuals => ({
  ...NO_ACTUALS,
  session: '9001:2',
  periods: [p],
});

describe('CorrectDrawer', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;
  let setup: ScheduleSetup;
  let closed: ReturnType<typeof vi.fn<() => void>>;

  const mount = async (p: ActualPeriod, d: ScheduleDetail = detail({ link: LINKED })) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    api.getScheduleActuals = vi.fn().mockResolvedValue(actuals(p));
    setup = new ScheduleSetup(4, api);
    await setup.load();
    await act(() =>
      render(
        <CorrectDrawer setup={setup} d={setup.detail.value!} stintNo={4} onClose={closed} />,
        host,
      ),
    );
  };
  const drawer = () => document.querySelector('dialog')!;
  const field = (label: string) =>
    [...drawer().querySelectorAll('label')]
      .find((l) => l.textContent?.startsWith(label))!
      .querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
  /** Lets the writes a change or click started finish: each waits for the one before. */
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  const change = async (el: HTMLInputElement | HTMLSelectElement, value: string) => {
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new Event('change'));
    });
    await settle();
  };
  const click = async (b: HTMLButtonElement) => {
    await act(async () => b.click());
    await settle();
  };
  const button = (text: string) =>
    [...drawer().querySelectorAll('button')].filter((b) => b.textContent === text);

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    closed = vi.fn<() => void>();
    api = {
      getSchedule: vi.fn(),
      updateSchedule: vi.fn(),
      setScheduleStatus: vi.fn(),
      removeScheduleMember: vi.fn(),
      copySchedule: vi.fn(),
      deleteSchedule: vi.fn(),
      listScheduleChanges: vi.fn().mockResolvedValue({ groups: [], next: null }),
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
      getScheduleActuals: vi.fn(),
      getScheduleForecast: vi.fn().mockResolvedValue(forecast()),
      setScheduleCorrection: vi.fn().mockResolvedValue(actuals(period())),
      removeScheduleCorrection: vi.fn().mockResolvedValue(actuals(period())),
      setSchedulePin: vi.fn(),
      getScheduleAlerts: vi.fn(),
      setScheduleChannel: vi.fn(),
    };
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('corrects the driver of every stint in the period', async () => {
    await mount(period());
    expect(drawer().getAttribute('aria-label')).toBe('Correct slot 1');
    await change(field('Driver'), '2');
    expect(api.setScheduleCorrection).toHaveBeenCalledTimes(2);
    expect(api.setScheduleCorrection).toHaveBeenNthCalledWith(1, 4, {
      target: 'stint',
      key: '4',
      field: 'driver',
      value: 2,
    });
    expect(api.setScheduleCorrection).toHaveBeenNthCalledWith(2, 4, {
      target: 'stint',
      key: '5',
      field: 'driver',
      value: 2,
    });
  });

  it('corrects the spotter, keyed by the first stint, and the slot', async () => {
    await mount(period());
    await change(field('Spotter'), '1');
    expect(api.setScheduleCorrection).toHaveBeenLastCalledWith(4, {
      target: 'period',
      key: '4',
      field: 'spotter',
      value: 1,
    });
    await change(field('Slot'), '3');
    expect(api.setScheduleCorrection).toHaveBeenLastCalledWith(4, {
      target: 'stint',
      key: '4',
      field: 'slot',
      value: 3,
    });
  });

  it("corrects a stint's start time", async () => {
    await mount(period());
    const start = drawer().querySelector<HTMLInputElement>(
      'section[aria-label="Stint 5"] input[type="datetime-local"]',
    )!;
    const later = toLocalInput('2027-01-23T12:35:00.000Z');
    await change(start, later);
    expect(api.setScheduleCorrection).toHaveBeenCalledWith(4, {
      target: 'stint',
      key: '5',
      field: 'start',
      value: '2027-01-23T12:35:00.000Z',
    });
  });

  it('marks a corrected field and puts it back to telemetry', async () => {
    const marked = period({
      manual: { driver: BY },
      driver: { userId: 2, name: 'Ben' },
      spotter: { driver: { userId: 1, name: 'Tom' }, manual: BY },
    });
    // The answer keeps the spotter's mark, so its way back stays on screen.
    api.removeScheduleCorrection = vi.fn().mockResolvedValue(actuals(marked));
    await mount(marked);
    expect(drawer().textContent).toContain(manualText(BY));
    expect((field('Driver') as HTMLSelectElement).value).toBe('2');
    await click(button('Back to telemetry')[0]!);
    expect(api.removeScheduleCorrection).toHaveBeenCalledWith(4, {
      target: 'stint',
      key: '4',
      field: 'driver',
    });
    expect(api.removeScheduleCorrection).toHaveBeenCalledWith(4, {
      target: 'stint',
      key: '5',
      field: 'driver',
    });
    await click(button('Back to the plan')[0]!);
    expect(api.removeScheduleCorrection).toHaveBeenLastCalledWith(4, {
      target: 'period',
      key: '4',
      field: 'spotter',
    });
  });

  it('says why a correction was refused, and closes on Done', async () => {
    api.setScheduleCorrection = vi
      .fn()
      .mockRejectedValue(new ApiError(409, 'Conflict', 'read_only', 'This schedule is completed'));
    await mount(period());
    await change(field('Spotter'), '1');
    expect(drawer().querySelector('[role="alert"]')?.textContent).toBe(
      'This schedule is completed',
    );
    await click(button('Done')[0]!);
    expect(closed).toHaveBeenCalled();
  });

  it('words the spotter as planned or set by hand', () => {
    expect(spotterText(period())).toBe('Spotter: Ben (as planned)');
    expect(spotterText(period({ spotter: { driver: null, manual: null } }))).toBe(
      'Spotter not set',
    );
    expect(
      spotterText(period({ spotter: { driver: { userId: 1, name: 'Tom' }, manual: BY } })),
    ).toBe('Spotter: Tom (manual)');
  });
});
