import '@tkottke90/theme-hexagon-tactical';
import { slotsOf, type ScheduleDetail } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { ApiError } from '@/services/api';
import { detail, forecast, MEMBER_CAN } from '@/testing/schedules';
import { startText } from './schedule.utils';
import { SetupPanel } from './setup-panels';

const STARTS = '2027-01-23T12:00:00Z';

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('the setup summary and its drawer', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;

  const mount = async (d: ScheduleDetail) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    const setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
    await setup.load();
    await act(() => render(<SetupPanel setup={setup} d={setup.detail.value!} />, host));
  };
  const row = (label: string) => {
    const dt = [...host.querySelectorAll('dt')].find((x) => x.textContent === label);
    return dt?.nextElementSibling?.textContent;
  };
  const rule = (id: string) => host.querySelector(`#rule-${id}`)!;
  const button = (text: string, within: ParentNode = host) =>
    [...within.querySelectorAll('button')].find((b) => b.textContent === text);
  const drawer = () => host.querySelector<HTMLDialogElement>('dialog[aria-label="Setup"]');
  const ask = (title: string) => host.querySelector(`dialog[aria-label="${title}"]`);
  const field = (label: string) =>
    drawer()!.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const type = async (label: string, value: string) => {
    const input = field(label);
    input.value = value;
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const click = async (el: HTMLElement | undefined | null) => {
    await act(async () => el!.click());
    await settle();
  };
  const open = () => click(button('Edit'));

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    api = {
      getSchedule: vi.fn(),
      updateSchedule: vi.fn().mockResolvedValue(detail()),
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

  describe('the summary', () => {
    it('lists the setup, and each rule as a sentence with its value', async () => {
      await mount(detail({ startsAt: STARTS, maxStintsInRow: 2, minRestMin: 90 }));
      expect(row('Event')).toBe('Daytona road course');
      expect(row('Starts')).toBe(startText(STARTS));
      expect(row('Duration')).toBe('6 h');
      expect(row('Stints')).toBe('120 min · 3 stints cover the race');
      expect(row('Lap time')).toBe('1:45.3');
      expect(row('Off plan')).toBe('10 min from the plan (8% of a stint)');
      expect(row('Repairs')).toBe('Stops over 3 min · alerts on');
      expect(rule('maxStintsInRow').querySelector('p')?.textContent).toBe(
        'No driver drives more than 2 stints back to back.',
      );
      expect(rule('minRest').querySelector('p')?.textContent).toBe(
        'Each driver rests at least 1 h 30 min between turns.',
      );
      expect(rule('minStints').textContent).toBe('No minimum stints per driver.');
      expect(rule('spotterIsDriver').textContent).toContain(
        'A slot’s spotter is never its driver.',
      );
      expect(rule('spotterIsDriver').textContent).toContain('Nothing in the plan breaks it.');
      expect(button('Edit')).toBeDefined();
    });

    it('says what is not set', async () => {
      await mount(detail({ event: null, durationMin: null, stintMin: null, lapTimeMs: null }));
      expect(row('Event')).toBe('None');
      expect(row('Starts')).toBe('Not set');
      expect(row('Duration')).toBe('Not set');
      expect(row('Stints')).toBe('Not set');
      expect(row('Lap time')).toBe('Not set');
      expect(row('Off plan')).toBe('10 min from the plan');
      expect(rule('maxStintsInRow').textContent).toBe(
        'Drivers may drive any number of stints back to back.',
      );
    });

    it('marks the slots that break a rule, the caller’s in bold', async () => {
      await mount(
        detail({
          maxStintsInRow: 1,
          positions: [
            { slotNo: 1, role: 'driver', userId: 1 },
            { slotNo: 2, role: 'driver', userId: 1 },
          ],
        }),
      );
      expect(rule('maxStintsInRow').textContent).toContain('Broken on slots 1, 2.');
      const yours = rule('maxStintsInRow').querySelectorAll('strong[aria-label$=", yours"]');
      expect([...yours].map((b) => b.textContent)).toEqual(['1', '2']);
    });

    it('offers no Edit to a member, or once the schedule is completed', async () => {
      await mount(detail({ can: MEMBER_CAN }));
      expect(button('Edit')).toBeUndefined();
      await act(() => render(null, host));
      await mount(detail({ status: 'completed', can: { ...detail().can, editSetup: false } }));
      expect(button('Edit')).toBeUndefined();
    });
  });

  describe('the drawer', () => {
    it('changes only a draft until Save, which sends the changed fields and closes', async () => {
      await mount(detail());
      await open();
      expect(drawer()?.hasAttribute('open')).toBe(true);
      await type('Event', 'Spa');
      await click(drawer()!.querySelector<HTMLButtonElement>('[aria-label="More: Stint length"]'));
      expect(api.updateSchedule).not.toHaveBeenCalled();

      await click(button('Save', drawer()!));
      expect(api.updateSchedule).toHaveBeenCalledTimes(1);
      expect(api.updateSchedule).toHaveBeenCalledWith(4, { event: 'Spa', stintMin: 125 });
      expect(drawer()).toBe(null);
    });

    it('closes without a request when nothing changed', async () => {
      await mount(detail());
      await open();
      await click(button('Save', drawer()!));
      expect(api.updateSchedule).not.toHaveBeenCalled();
      expect(drawer()).toBe(null);
    });

    it('puts the name back when it is emptied', async () => {
      await mount(detail());
      await open();
      await type('Schedule name', '  ');
      expect(field('Schedule name').value).toBe('Daytona 24');
      await click(button('Save', drawer()!));
      expect(api.updateSchedule).not.toHaveBeenCalled();
    });

    it('follows the draft in the stint and off-plan notes', async () => {
      await mount(detail());
      await open();
      await click(drawer()!.querySelector<HTMLButtonElement>('[aria-label="Less: Stint length"]'));
      const slots = slotsOf({ durationMin: 360, stintMin: 115 }).length;
      expect(drawer()!.textContent).toContain(`${slots} stints cover the race.`);
      expect(drawer()!.textContent).toContain('That is 9% of a 115 min stint.');
    });

    it('asks before a shorter race clears names; cancelling keeps the draft', async () => {
      await mount(detail({ positions: [{ slotNo: 3, role: 'driver', userId: 2 }] }));
      await open();
      await type('Duration', '4');
      await click(button('Save', drawer()!));
      const clear = () => ask('Clear names on removed slots?');
      expect(clear()?.textContent).toContain('This clears 1 name on slot 3.');
      expect(api.updateSchedule).not.toHaveBeenCalled();

      await click(button('Cancel', clear()!));
      expect(clear()).toBe(null);
      expect(field('Duration').value).toBe('4');
      expect(api.updateSchedule).not.toHaveBeenCalled();

      await click(button('Save', drawer()!));
      await click(button('Clear them', clear()!));
      expect(api.updateSchedule).toHaveBeenCalledWith(4, { durationMin: 240 });
      expect(drawer()).toBe(null);
    });

    it('stays open with the reason when the save is refused', async () => {
      api.updateSchedule = vi
        .fn()
        .mockRejectedValue(
          new ApiError(400, 'Bad request', 'invalid', 'Stint length must be 5 to 360'),
        );
      await mount(detail());
      await open();
      await type('Event', 'Spa');
      await click(button('Save', drawer()!));
      expect(drawer()?.querySelector('[role="alert"]')?.textContent).toBe(
        'Stint length must be 5 to 360',
      );
      expect(field('Event').value).toBe('Spa');
    });

    it('asks before discarding changes, and closes at once without any', async () => {
      await mount(detail());
      await open();
      await type('Event', 'Spa');
      await click(button('Cancel', drawer()!));
      const discard = () => ask('Discard your changes?');
      await click(button('Keep editing', discard()!));
      expect(field('Event').value).toBe('Spa');

      await click(button('Cancel', drawer()!));
      await click(button('Discard', discard()!));
      expect(drawer()).toBe(null);
      expect(api.updateSchedule).not.toHaveBeenCalled();
      expect(row('Event')).toBe('Daytona road course');

      await open();
      await click(button('Cancel', drawer()!));
      expect(drawer()).toBe(null);
    });
  });
});
