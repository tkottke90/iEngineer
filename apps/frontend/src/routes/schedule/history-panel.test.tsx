import '@tkottke90/theme-hexagon-tactical';
import type { ScheduleChangePage } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { ApiError } from '@/services/api';
import { detail, forecast, group } from '@/testing/schedules';
import { HistoryPanel } from './history-panel';

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

/** Groups `from` down to `to`, newest first, each by Tom setting the stint length. */
const groups = (from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, i) => group(String(from - i)));

describe('the history panel and drawer', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;
  let setup: ScheduleSetup;

  const mount = async (...pages: ScheduleChangePage[]) => {
    const list = vi.fn();
    for (const page of pages) list.mockResolvedValueOnce(page);
    list.mockResolvedValue({ groups: [], next: null });
    api.listScheduleChanges = list;
    setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
    await setup.load();
    await act(() => render(<HistoryPanel setup={setup} d={setup.detail.value!} />, host));
  };
  const lines = (label: string) =>
    [...host.querySelectorAll(`ul[aria-label="${label}"] > li`)].map((li) => li.textContent);
  const button = (text: string, within: ParentNode = host) =>
    [...within.querySelectorAll('button')].find((b) => b.textContent === text);
  const drawer = () => host.querySelector('dialog[aria-label="History"]');
  const click = async (el: Element | undefined | null) => {
    await act(async () => (el as HTMLButtonElement).click());
    await settle();
  };

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    api = {
      getSchedule: vi.fn().mockResolvedValue(detail()),
      updateSchedule: vi.fn(),
      setScheduleStatus: vi.fn(),
      removeScheduleMember: vi.fn(),
      copySchedule: vi.fn(),
      deleteSchedule: vi.fn(),
      listScheduleChanges: vi.fn(),
      setSchedulePosition: vi.fn(),
      updateMyScheduleSettings: vi.fn(),
      undoScheduleChange: vi.fn().mockResolvedValue(detail()),
      restoreSchedulePositions: vi.fn().mockResolvedValue(detail()),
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
    it("names no one for the system's plan state, and offers no Undo", async () => {
      await mount({
        groups: [
          group('9', {
            by: null,
            byUserId: null,
            scope: 'plan',
            entries: [
              {
                scope: 'plan',
                kind: 'plan_state',
                target: 'plan_state',
                before: 'on',
                after: 'off',
              },
            ],
            undo: { ok: false, reason: 'It cannot be undone' },
          }),
        ],
        next: null,
      });
      expect(lines('History')[0]).toMatch(/^The schedule went off plan ·/);
      expect(button('Undo')).toBe(undefined);
    });

    it('shows the newest 3 groups, with Undo but no Restore to here', async () => {
      await mount({ groups: groups(5, 1), next: null });
      expect(host.querySelectorAll('ul[aria-label="History"] > li')).toHaveLength(3);
      const buttons = [...host.querySelectorAll('ul[aria-label="History"] button')];
      expect(buttons.map((b) => b.textContent)).toEqual(['Undo', 'Undo', 'Undo']);
      // The live view's Changes link here.
      expect(host.querySelector('#history')?.getAttribute('aria-label')).toBe('History');
    });

    it('undoes from the panel, and says why when refused', async () => {
      api.undoScheduleChange = vi
        .fn()
        .mockRejectedValue(new ApiError(409, 'Conflict', 'conflict', 'Ben changed it after this.'));
      await mount({ groups: groups(2, 1), next: null });
      await click(button('Undo'));
      expect(api.undoScheduleChange).toHaveBeenCalledWith(4, '2');
      expect(host.querySelector('[role="alert"]')?.textContent).toBe('Ben changed it after this.');
    });

    it('offers All history only when there is more than it shows', async () => {
      await mount({ groups: groups(3, 1), next: null });
      expect(button('All history')).toBeUndefined();
      await act(() => render(null, host));

      await mount({ groups: groups(4, 1), next: null });
      expect(button('All history')).toBeDefined();
      await act(() => render(null, host));

      await mount({ groups: groups(5, 3), next: '3' });
      expect(button('All history')).toBeDefined();
    });
  });

  describe('the drawer', () => {
    it('lists every group with Undo and Restore to here, and pages back with Show more', async () => {
      await mount({ groups: groups(6, 3), next: '3' }, { groups: groups(3, 1), next: null });
      await click(button('All history'));
      expect(drawer()?.hasAttribute('open')).toBe(true);
      expect(lines('All history')).toHaveLength(4);
      expect(
        [...drawer()!.querySelectorAll('ul button')].filter(
          (b) => b.textContent === 'Restore to here',
        ),
      ).toHaveLength(4);

      await click(button('Show more', drawer()!));
      expect(api.listScheduleChanges).toHaveBeenLastCalledWith(4, { before: '3' });
      expect(lines('All history')).toHaveLength(6);
      expect(button('Show more', drawer()!)).toBeUndefined();
    });

    it('asks before restoring, then restores', async () => {
      await mount({ groups: groups(4, 1), next: null });
      await click(button('All history'));
      await click(button('Restore to here', drawer()!));
      const ask = host.querySelector('dialog[aria-label="Restore the signup?"]');
      expect(ask?.textContent).toContain('You can undo this.');
      expect(api.restoreSchedulePositions).not.toHaveBeenCalled();
      await click(button('Restore', ask!));
      expect(api.restoreSchedulePositions).toHaveBeenCalledWith(4, '4');
      expect(drawer()).not.toBe(null);
    });

    it('shows a change that arrives while it is open at the top', async () => {
      await mount(
        { groups: groups(4, 1), next: null },
        { groups: [group('5', { by: 'Ben' })], next: null },
      );
      await click(button('All history'));
      await act(() => setup.refresh());
      expect(lines('All history')).toHaveLength(5);
      expect(lines('All history')[0]).toContain('Ben');
    });

    it('closes with ✕', async () => {
      await mount({ groups: groups(4, 1), next: null });
      await click(button('All history'));
      await click(drawer()!.querySelector('[aria-label="Close"]'));
      expect(drawer()).toBe(null);
    });
  });
});
