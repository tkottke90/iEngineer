import '@tkottke90/theme-hexagon-tactical';
import type { ScheduleDetail } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { detail, forecast, MEMBER_CAN, NO_LINK } from '@/testing/schedules';
import { EndRaceDialog, SessionPanel } from './session-panel';

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

const LINKED: ScheduleDetail['link'] = {
  ...NO_LINK,
  state: 'linked',
  sessionBase: '9001',
  carIdx: 12,
  car: { number: '12', team: 'Team Hex' },
  session: { key: '9001:2', track: 'Daytona', type: 'Race', running: true },
};

describe('the Session panel', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;
  let setup: ScheduleSetup;

  const mount = async (d: ScheduleDetail) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
    await setup.load();
    const linking = signal(false);
    await act(() =>
      render(<SessionPanel setup={setup} d={setup.detail.value!} linking={linking} />, host),
    );
  };
  const button = (text: string, within: ParentNode = host) =>
    [...within.querySelectorAll('button')].find((b) => b.textContent === text);
  const drawer = () => host.querySelector('dialog[aria-label="Link a session"]');
  const click = async (el: Element | undefined | null) => {
    await act(async () => (el as HTMLButtonElement).click());
    await settle();
  };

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
      updateMyScheduleSettings: vi.fn(),
      undoScheduleChange: vi.fn(),
      restoreSchedulePositions: vi.fn(),
      applySchedulePlan: vi.fn(),
      replanSchedule: vi.fn(),
      listLinkSessions: vi.fn().mockResolvedValue([
        {
          sessionBase: '9001',
          key: '9001:2',
          track: 'Daytona',
          type: 'Race',
          startedAt: new Date().toISOString(),
        },
      ]),
      linkSchedule: vi.fn().mockResolvedValue(detail({ link: LINKED })),
      unlinkSchedule: vi.fn().mockResolvedValue(detail()),
      goLiveSchedule: vi.fn(),
      endScheduleRace: vi.fn().mockResolvedValue(detail({ status: 'completed' })),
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

  it('offers the owner Link when nothing is linked, and a member nothing', async () => {
    await mount(detail());
    expect(host.textContent).toContain('Not linked to a session.');
    expect(button('Link')).toBeDefined();
    render(null, host);
    await mount(detail({ can: MEMBER_CAN }));
    expect(button('Link')).toBeUndefined();
  });

  it('links one of the owner’s live sessions from the drawer', async () => {
    await mount(detail());
    await click(button('Link'));
    expect(drawer()?.textContent).toContain('Daytona · Race');
    await click(button('Link', drawer()!));
    expect(api.linkSchedule).toHaveBeenCalledWith(4, { sessionBase: '9001' });
    expect(drawer()).toBe(null);
  });

  it('arms for race day, or says what it needs first', async () => {
    await mount(detail({ startsAt: '2027-01-23T12:00:00Z' }));
    await click(button('Link'));
    await click(button('Link to the next session I join on race day', drawer()!));
    expect(api.linkSchedule).toHaveBeenCalledWith(4, { next: true });

    render(null, host);
    await mount(detail({ startsAt: null }));
    await click(button('Link'));
    expect(drawer()?.textContent).toContain('Set the start time and duration first');
  });

  it('shows the armed window, and cancels it', async () => {
    const window = { from: '2027-01-23T06:00:00Z', to: '2027-01-24T12:00:00Z' };
    await mount(detail({ link: { ...NO_LINK, state: 'armed', window } }));
    expect(host.textContent).toContain('Waiting for your next session between');
    await click(button('Cancel'));
    expect(api.unlinkSchedule).toHaveBeenCalledWith(4);
  });

  it('shows the linked session and car, and asks before unlinking', async () => {
    await mount(detail({ link: LINKED }));
    expect(host.textContent).toContain('Daytona · Race');
    expect(host.textContent).toContain('Running');
    expect(host.textContent).toContain('Car #12 · Team Hex');
    await click(button('Unlink'));
    const ask = host.querySelector('dialog[aria-label="Unlink the session?"]')!;
    expect(api.unlinkSchedule).not.toHaveBeenCalled();
    await click(button('Unlink', ask));
    expect(api.unlinkSchedule).toHaveBeenCalledWith(4);
  });

  it('says it is looking for the car until it is found', async () => {
    await mount(detail({ link: { ...LINKED, carIdx: null, car: null } }));
    expect(host.textContent).toContain('Looking for your car…');
  });

  describe('End race', () => {
    const mountDialog = async (d: ScheduleDetail) => {
      api.getSchedule = vi.fn().mockResolvedValue(d);
      setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
      await setup.load();
      await act(() =>
        render(<EndRaceDialog setup={setup} d={setup.detail.value!} onClose={() => {}} />, host),
      );
    };
    const type = async (text: string) => {
      const input = host.querySelector<HTMLInputElement>('dialog input')!;
      input.value = text;
      await act(async () => {
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    it('ends the race only once the schedule’s name is typed, warning while it runs', async () => {
      await mountDialog(detail({ status: 'live', link: LINKED }));
      expect(host.textContent).toContain('The session is still running.');
      const end = button('End race')!;
      await type('Daytona');
      expect(end.disabled).toBe(true);
      await type('Daytona 24');
      expect(end.disabled).toBe(false);
      await act(async () => {
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }));
      });
      await settle();
      expect(api.endScheduleRace).toHaveBeenCalledWith(4, 'Daytona 24');
    });
  });
});
