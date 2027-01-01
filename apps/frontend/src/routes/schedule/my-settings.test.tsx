import '@tkottke90/theme-hexagon-tactical';
import type { ScheduleDetail, ScheduleDetailMember } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { ApiError } from '@/services/api';
import { detail, forecast, member, MEMBER_CAN } from '@/testing/schedules';
import { MySettingsPanel } from './my-settings-panel';
import { hourLabel, hourRanges } from './schedule.utils';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const STARTED = { startsAt: '2027-01-23T12:00:00Z' };
const H = (hour: number) => `2027-01-23T${String(hour).padStart(2, '0')}:00:00.000Z`;

const me = (over: Partial<ScheduleDetailMember> = {}) =>
  member({ userId: 1, name: 'Tom', colour: '#60a5fa', owner: true, ...over });

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('my availability & preferences', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;
  let setup: ScheduleSetup;

  const mount = async (d: ScheduleDetail) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
    await setup.load();
    const draw = () =>
      render(
        <MySettingsPanel setup={setup} d={setup.detail.value!} check={setup.check.value!} />,
        host,
      );
    await act(draw);
    return draw;
  };
  const row = (label: string) => {
    const dt = [...host.querySelectorAll('dt')].find((x) => x.textContent === label);
    return dt?.nextElementSibling?.textContent;
  };
  const button = (text: string, within: ParentNode = host) =>
    [...within.querySelectorAll('button')].find((b) => b.textContent === text)!;
  // jsdom's selector engine misses an attribute value with "&" in it, so the label is compared directly.
  const drawer = () =>
    [...host.querySelectorAll('dialog')].find(
      (d) => d.getAttribute('aria-label') === 'My availability & preferences',
    ) ?? null;
  const hourButton = (key: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Hours"] button')].find((b) =>
      b.getAttribute('aria-label')!.startsWith(`${hourLabel(key)}:`),
    )!;
  const open = () => act(async () => button('Edit').click());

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
      updateMyScheduleSettings: vi.fn().mockResolvedValue(detail(STARTED)),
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
    };
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  describe('the panel', () => {
    it('summarises a member’s hours, preferences and alert lead', async () => {
      await mount(
        detail({
          ...STARTED,
          members: [
            me({
              availability: { [H(13)]: 'hard', [H(14)]: 'hard', [H(16)]: 'soft' },
              availabilitySet: true,
              preferredHours: [7, 8, 9],
              timeZone: ZONE,
              targetStints: 4,
              preferencesSet: true,
              alertLeadMin: 15,
            }),
          ],
        }),
      );
      expect(row('Can’t')).toBe(hourRanges([H(13), H(14)]));
      expect(row('Rather not')).toBe(hourRanges([H(16)]));
      expect(row('Prefers')).toBe('07:00–10:00');
      expect(row('Target')).toBe('4 stints');
      expect(row('Alerts')).toBe('15 min before your turn');
      expect(button('Edit')).toBeDefined();
    });

    it('says what is not set yet, and that availability waits for a start time', async () => {
      await mount(detail());
      expect(row('Availability')).toBe('Waits for the owner to set the start time and duration');
      expect(row('Preferences')).toBe('Not set yet');
      await act(() => render(null, host));
      await mount(detail(STARTED));
      expect(row('Availability')).toBe('Not set yet');
    });

    it('lists what the plan misses, and offers no Edit when settings cannot change', async () => {
      await mount(
        detail({
          can: { ...MEMBER_CAN, editOwn: false },
          members: [me({ targetStints: 2, preferencesSet: true })],
          positions: [{ slotNo: 1, role: 'driver', userId: 1 }],
        }),
      );
      expect(
        host.querySelector('[aria-label="Preferences the plan misses"]')?.textContent,
      ).toContain('You drive 1 stint; your target is 2.');
      expect(button('Edit')).toBeUndefined();
    });
  });

  describe('the drawer', () => {
    it('changes only a draft until Save, which sends everything at once and closes', async () => {
      await mount(detail(STARTED));
      await open();
      expect(drawer()?.hasAttribute('open')).toBe(true);
      await act(async () => hourButton(H(12)).click());
      expect(hourButton(H(12)).dataset.level).toBe('soft');
      expect(api.updateMyScheduleSettings).not.toHaveBeenCalled();

      await act(async () => button('Save', drawer()!).click());
      await settle();
      expect(api.updateMyScheduleSettings).toHaveBeenCalledTimes(1);
      expect(api.updateMyScheduleSettings).toHaveBeenCalledWith(4, {
        availability: { [H(12)]: 'soft' },
        preferences: { preferredHours: [], timeZone: ZONE, targetStints: null },
        alertLeadMin: 10,
      });
      expect(drawer()).toBe(null);
    });

    it('leaves availability out without a race window', async () => {
      await mount(detail());
      await open();
      expect(drawer()?.textContent).toContain('The owner has to set the start time and duration');
      await act(async () => button('Save', drawer()!).click());
      await settle();
      expect(api.updateMyScheduleSettings).toHaveBeenCalledWith(4, {
        preferences: { preferredHours: [], timeZone: ZONE, targetStints: null },
        alertLeadMin: 10,
      });
    });

    it('stays open with the reason when the save is refused', async () => {
      api.updateMyScheduleSettings = vi
        .fn()
        .mockRejectedValue(
          new ApiError(400, 'Bad request', 'invalid', 'That hour is not in the race'),
        );
      await mount(detail(STARTED));
      await open();
      await act(async () => hourButton(H(12)).click());
      await act(async () => button('Save', drawer()!).click());
      await settle();
      expect(drawer()?.querySelector('[role="alert"]')?.textContent).toBe(
        'That hour is not in the race',
      );
      expect(hourButton(H(12)).dataset.level).toBe('soft');
    });

    it('asks before discarding changes, and keeps them on Keep editing', async () => {
      await mount(detail(STARTED));
      await open();
      await act(async () => hourButton(H(12)).click());
      await act(async () => button('Cancel', drawer()!).click());
      const ask = () => host.querySelector('dialog[aria-label="Discard your changes?"]');
      expect(ask()?.hasAttribute('open')).toBe(true);

      await act(async () => button('Keep editing', ask()!).click());
      expect(ask()).toBe(null);
      expect(hourButton(H(12)).dataset.level).toBe('soft');

      await act(async () => button('Cancel', drawer()!).click());
      await act(async () => button('Discard', ask()!).click());
      await settle();
      expect(drawer()).toBe(null);
      expect(api.updateMyScheduleSettings).not.toHaveBeenCalled();
    });

    it('closes at once without changes', async () => {
      await mount(detail(STARTED));
      await open();
      await act(async () => button('Cancel', drawer()!).click());
      expect(drawer()).toBe(null);
      expect(host.querySelector('dialog[aria-label="Discard your changes?"]')).toBe(null);
    });
  });
});
