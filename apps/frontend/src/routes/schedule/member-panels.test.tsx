import '@tkottke90/theme-hexagon-tactical';
import type { ScheduleDetail } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { detail, member } from '@/testing/schedules';
import { AvailabilityGrid } from './availability-grid';
import { MyPreferences } from './my-preferences';
import { hourLabel } from './schedule.utils';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const STARTED = { startsAt: '2027-01-23T12:00:00Z' };
const H12 = '2027-01-23T12:00:00.000Z';

describe('member panels', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;
  let setup: ScheduleSetup;

  const mount = async (d: ScheduleDetail) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    setup = new ScheduleSetup(4, api);
    await setup.load();
    await act(() =>
      render(
        <>
          <AvailabilityGrid setup={setup} d={setup.detail.value!} />
          <MyPreferences setup={setup} d={setup.detail.value!} check={setup.check.value!} />
        </>,
        host,
      ),
    );
  };
  const hourButton = (key: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Hours"] button')].find((b) =>
      b.getAttribute('aria-label')!.startsWith(`${hourLabel(key)}:`),
    )!;
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    api = {
      getSchedule: vi.fn(),
      updateSchedule: vi.fn(),
      setScheduleStatus: vi.fn(),
      removeScheduleMember: vi.fn(),
      copySchedule: vi.fn(),
      deleteSchedule: vi.fn(),
      listScheduleChanges: vi.fn().mockResolvedValue({ groups: [], next: null }),
      setSchedulePosition: vi.fn(),
      updateMyScheduleSettings: vi.fn().mockImplementation(async () => detail(STARTED)),
      undoScheduleChange: vi.fn().mockResolvedValue(detail()),
      restoreSchedulePositions: vi.fn().mockResolvedValue(detail()),
    };
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    vi.useRealTimers();
  });

  describe('AvailabilityGrid', () => {
    it('asks for a start time before showing hours', async () => {
      await mount(detail());
      expect(host.textContent).toContain('The owner has to set the start time and duration');
      expect(host.querySelector('[aria-label="Hours"]')).toBe(null);
    });

    it('shows each hour of the race in local time', async () => {
      await mount(detail(STARTED));
      const hours = host.querySelectorAll('[aria-label="Hours"] button');
      expect(hours).toHaveLength(6);
      expect(hours[0].getAttribute('aria-label')).toBe(`${hourLabel(H12)}: Open`);
    });

    it('cycles an hour and saves the whole map once the taps stop', async () => {
      await mount(detail(STARTED));
      vi.useFakeTimers();
      act(() => hourButton(H12).click());
      expect(hourButton(H12).dataset.level).toBe('soft');
      act(() => hourButton(H12).click());
      expect(hourButton(H12).dataset.level).toBe('hard');
      expect(api.updateMyScheduleSettings).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(api.updateMyScheduleSettings).toHaveBeenCalledTimes(1);
      expect(api.updateMyScheduleSettings).toHaveBeenCalledWith(4, {
        availability: { [H12]: 'hard' },
      });
    });

    it('drops hours outside the race when it saves', async () => {
      await mount(
        detail({
          ...STARTED,
          members: [
            member({
              userId: 1,
              name: 'Tom',
              colour: '#60a5fa',
              owner: true,
              availability: { '2027-01-22T09:00:00.000Z': 'hard' },
              availabilitySet: true,
            }),
          ],
        }),
      );
      vi.useFakeTimers();
      act(() => hourButton(H12).click());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(api.updateMyScheduleSettings).toHaveBeenCalledWith(4, {
        availability: { [H12]: 'soft' },
      });
    });

    it('saves an untouched map as set when asked', async () => {
      await mount(detail(STARTED));
      expect(host.textContent).toContain('Not set yet.');
      await act(async () => button('Save as shown').click());
      expect(api.updateMyScheduleSettings).toHaveBeenCalledWith(4, { availability: {} });
    });
  });

  describe('MyPreferences', () => {
    it('saves the hours with the browser’s time zone once the taps stop', async () => {
      await mount(detail(STARTED));
      vi.useFakeTimers();
      act(() =>
        host
          .querySelector<HTMLButtonElement>('[aria-label="Preferred hours"] [aria-label="09:00"]')!
          .click(),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(api.updateMyScheduleSettings).toHaveBeenCalledWith(4, {
        preferences: { preferredHours: [9], timeZone: ZONE, targetStints: null },
      });
    });

    it('lists what the plan misses of the caller’s preferences', async () => {
      await mount(
        detail({
          members: [
            member({ userId: 1, name: 'Tom', colour: '#60a5fa', owner: true, targetStints: 2 }),
          ],
          positions: [{ slotNo: 1, role: 'driver', userId: 1 }],
        }),
      );
      expect(
        host.querySelector('[aria-label="Preferences the plan misses"]')?.textContent,
      ).toContain('You drive 1 stint; your target is 2.');
    });
  });
});
