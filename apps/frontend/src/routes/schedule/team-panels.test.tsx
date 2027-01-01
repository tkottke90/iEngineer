import '@tkottke90/theme-hexagon-tactical';
import type { ScheduleDetail } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { detail, forecast, member, MEMBER_CAN } from '@/testing/schedules';
import { TeamPanels, WarningsPanel } from './team-panels';

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('the Team panel and drawer', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;

  const mount = async (d: ScheduleDetail) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    const setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
    await setup.load();
    await act(() => render(<TeamPanels setup={setup} d={setup.detail.value!} />, host));
  };
  const rows = () =>
    [...host.querySelectorAll('table[aria-label="Team"] tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );
  const button = (text: string, within: ParentNode = host) =>
    [...within.querySelectorAll('button')].find((b) => b.textContent === text);
  const drawer = () => host.querySelector('dialog[aria-label="Team"]');
  const cards = () =>
    [...host.querySelectorAll('ul[aria-label="Members"] > li')].map((li) => li.textContent);
  const click = async (el: Element | undefined | null) => {
    await act(async () => (el as HTMLButtonElement).click());
    await settle();
  };

  // Tom (the caller, the owner) drives slot 1; Ben drives slot 2 and spots slot 1, and has set his preferences.
  const TEAM = detail({
    positions: [
      { slotNo: 1, role: 'driver', userId: 1 },
      { slotNo: 2, role: 'driver', userId: 2 },
      { slotNo: 1, role: 'spotter', userId: 2 },
    ],
    members: [
      member({ userId: 2, name: 'Ben', colour: '#fb923c', targetStints: 2, preferencesSet: true }),
      member({ userId: 1, name: 'Tom', colour: '#60a5fa', owner: true }),
    ],
  });

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    api = {
      getSchedule: vi.fn(),
      updateSchedule: vi.fn(),
      setScheduleStatus: vi.fn(),
      removeScheduleMember: vi.fn().mockResolvedValue(detail()),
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

  describe('the panel', () => {
    it('lists the caller first, with stints driven and spotted and the progress', async () => {
      await mount(TEAM);
      expect(rows()).toEqual([
        ['Tom(you)Owner', '1', '0', 'Partly'],
        ['Ben', '1', '1', 'Partly'],
      ]);
    });

    it('gives the caller’s laps against the fair share, or says what it needs', async () => {
      await mount(TEAM);
      // 360 minutes at 105.3 s is 205.1 laps over three two-hour slots: one slot is 68 laps.
      expect(host.textContent).toMatch(/You: 68 laps · fair share \d+ each/);
      await act(() => render(null, host));
      await mount(detail({ lapTimeMs: null }));
      expect(host.textContent).toContain(
        'Set the duration and planned lap time to see the fair share.',
      );
    });

    it('offers Details to a member too', async () => {
      await mount(detail({ can: MEMBER_CAN }));
      expect(button('Details')).toBeDefined();
    });
  });

  describe('the drawer', () => {
    it('shows each member’s stints, laps, target and progress', async () => {
      await mount(TEAM);
      await click(button('Details'));
      expect(drawer()?.hasAttribute('open')).toBe(true);
      const [tom, ben] = cards();
      expect(tom).toContain('Drives 1 · Spots 0 · 68 laps · No target');
      expect(ben).toContain('Drives 1 · Spots 1 · 68 laps · Target 2');
      expect(drawer()!.textContent).toContain(
        'Drivers join by opening the team link. A removed driver can rejoin with it.',
      );
    });

    it('lets the owner remove anyone but themselves, after asking', async () => {
      await mount(TEAM);
      await click(button('Details'));
      expect(host.querySelector('[aria-label="Remove Tom"]')).toBe(null);
      await click(host.querySelector('[aria-label="Remove Ben"]'));
      const ask = host.querySelector('dialog[aria-label="Remove Ben?"]')!;
      expect(ask.textContent).toContain('This clears the 2 positions Ben holds.');
      expect(api.removeScheduleMember).not.toHaveBeenCalled();
      await click(button('Remove', ask));
      expect(api.removeScheduleMember).toHaveBeenCalledWith(4, 2);
      expect(drawer()).not.toBe(null);
    });

    it('offers a member no Remove, and closes with ✕', async () => {
      await mount(detail({ can: MEMBER_CAN }));
      await click(button('Details'));
      expect(drawer()!.querySelectorAll('[aria-label^="Remove "]')).toHaveLength(0);
      await click(drawer()!.querySelector('[aria-label="Close"]'));
      expect(drawer()).toBe(null);
    });
  });

  it('renders only the Team panel; the page places the warnings', async () => {
    await mount(TEAM);
    const titles = [...host.querySelectorAll('section[aria-label]')].map((s) =>
      s.getAttribute('aria-label'),
    );
    expect(titles).toEqual(['Team']);
  });

  it('links each warning to its rule', async () => {
    api.getSchedule = vi.fn().mockResolvedValue(
      detail({
        maxStintsInRow: 1,
        positions: [
          { slotNo: 1, role: 'driver', userId: 1 },
          { slotNo: 2, role: 'driver', userId: 1 },
        ],
      }),
    );
    const setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
    await setup.load();
    await act(() =>
      render(<WarningsPanel d={setup.detail.value!} check={setup.check.value!} />, host),
    );
    expect(host.querySelector('[aria-label="Warnings"] a')?.getAttribute('href')).toBe(
      '#rule-maxStintsInRow',
    );
  });
});
