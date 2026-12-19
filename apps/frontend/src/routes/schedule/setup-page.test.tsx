import '@tkottke90/theme-hexagon-tactical';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { ApiError } from '@/services/api';
import { detail, group, MEMBER_CAN } from '@/testing/schedules';
import { SetupPage } from './setup-page';

const nav = vi.hoisted(() => ({ route: vi.fn() }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/schedule/4', query: {} }),
  useRoute: () => ({ params: { id: '4' }, path: '', query: {} }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <>
      <header data-testid="sub-header">{subHeader}</header>
      <main>{children}</main>
    </>
  ),
}));

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('SetupPage', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;

  const mount = async () => {
    // No socket in a test: the live signals are a stand-in that never fires.
    const quiet = { subscribe: () => () => {} };
    await act(() => render(<SetupPage setup={new ScheduleSetup(4, api, quiet)} />, host));
    await settle();
  };
  const byLabel = <T extends Element>(label: string) =>
    host.querySelector<T & HTMLElement>(`[aria-label="${label}"]`)!;
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    nav.route.mockReset();
    api = {
      getSchedule: vi.fn().mockResolvedValue(detail()),
      updateSchedule: vi.fn().mockResolvedValue(detail()),
      setScheduleStatus: vi.fn().mockResolvedValue(detail({ status: 'signup_open' })),
      removeScheduleMember: vi.fn().mockResolvedValue(detail()),
      copySchedule: vi.fn().mockResolvedValue(detail({ id: 9 })),
      deleteSchedule: vi.fn().mockResolvedValue(undefined),
      listScheduleChanges: vi.fn().mockResolvedValue({ groups: [], next: null }),
      setSchedulePosition: vi.fn().mockResolvedValue({ positions: [], replaced: null }),
      updateMyScheduleSettings: vi.fn().mockResolvedValue(detail()),
      undoScheduleChange: vi.fn().mockResolvedValue(detail()),
      restoreSchedulePositions: vi.fn().mockResolvedValue(detail()),
    };
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    vi.useRealTimers();
  });

  describe('sub-header', () => {
    const sub = () => host.querySelector('[data-testid="sub-header"]')!;

    it('holds the breadcrumb, the status and the owner’s actions', async () => {
      await mount();
      expect(sub().querySelector('nav[aria-label="Breadcrumb"]')?.textContent).toBe(
        'Schedules/Daytona 24',
      );
      expect(sub().querySelector('.ht-tag')?.textContent).toBe('Draft');
      expect(sub().querySelector('[role="group"][aria-label="Status"]')).not.toBe(null);
      const buttons = [...sub().querySelectorAll('button')].map((b) => b.textContent);
      expect(buttons).toEqual(['Draft', 'Signup open', 'Final', 'Copy', 'Delete']);
      expect(host.querySelector('main section[aria-label="Schedule"]')).toBe(null);
    });

    it('shows a member the breadcrumb and status but no owner actions', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(detail({ can: MEMBER_CAN }));
      await mount();
      expect(sub().querySelector('[aria-current="page"]')?.textContent).toBe('Daytona 24');
      expect(sub().querySelectorAll('button')).toHaveLength(0);
    });

    it('keeps "Schedules" as a link back when the schedule cannot load', async () => {
      api.getSchedule = vi.fn().mockRejectedValue(new ApiError(404, 'Not found', 'not_found'));
      await mount();
      expect(sub().querySelector('nav a')?.getAttribute('href')).toBe('/schedule');
      expect(sub().querySelector('[aria-current]')).toBe(null);
      expect(host.querySelector('main [role="alert"]')?.textContent).toBe(
        'That schedule no longer exists',
      );
    });

    it('edits the name in the Setup panel', async () => {
      await mount();
      const name = host.querySelector<HTMLInputElement>(
        'section[aria-label="Setup"] input[aria-label="Schedule name"]',
      )!;
      expect(name.value).toBe('Daytona 24');
      name.value = 'Spa 24';
      await act(async () => {
        name.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(api.updateSchedule).toHaveBeenCalledWith(4, { name: 'Spa 24' });
    });
  });

  it('puts the join link between Setup and the roster', async () => {
    await mount();
    const [left, , right] = [...host.querySelectorAll('main .grid > *')];
    const titles = (column: Element) =>
      [...column.querySelectorAll(':scope > section[aria-label]')].map((s) =>
        s.getAttribute('aria-label'),
      );
    expect(titles(left)).toEqual(['Setup', 'Share with the team', 'Roster']);
    expect(titles(right)).not.toContain('Share with the team');
  });

  it('shows one settings summary in place of the two old member panels', async () => {
    await mount();
    const titles = [...host.querySelectorAll('section[aria-label]')].map((s) =>
      s.getAttribute('aria-label'),
    );
    expect(titles).toContain('My availability & preferences');
    expect(titles).not.toContain('My availability');
    expect(titles).not.toContain('My preferences');
  });

  it('lets the owner edit the setup, the status and the roster', async () => {
    await mount();
    expect(byLabel<HTMLInputElement>('Schedule name').value).toBe('Daytona 24');
    expect(byLabel<HTMLInputElement>('Stint length').disabled).toBe(false);
    expect(host.querySelector('[role="group"][aria-label="Status"]')).not.toBe(null);
    expect(byLabel('Remove Ben')).not.toBe(null);
    expect(button('Delete')).toBeDefined();
  });

  it('shows an invited driver the same page, read-only', async () => {
    api.getSchedule = vi.fn().mockResolvedValue(detail({ can: MEMBER_CAN }));
    await mount();
    expect(host.querySelector('h1')?.textContent).toBe('Daytona 24');
    expect(byLabel<HTMLInputElement>('Stint length').disabled).toBe(true);
    expect(byLabel<HTMLInputElement>('Event').disabled).toBe(true);
    expect(host.querySelector('[role="group"][aria-label="Status"]')).toBe(null);
    expect(host.querySelector('[aria-label="Remove Ben"]')).toBe(null);
    expect(button('Delete')).toBeUndefined();
    expect(button('Open signup')).toBeUndefined();
  });

  it('saves a burst of stepper taps once', async () => {
    await mount();
    vi.useFakeTimers();
    const more = byLabel<HTMLButtonElement>('More: Stint length');
    act(() => more.click());
    act(() => more.click());
    act(() => more.click());
    expect(byLabel<HTMLInputElement>('Stint length').value).toBe('135');
    expect(api.updateSchedule).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(api.updateSchedule).toHaveBeenCalledTimes(1);
    expect(api.updateSchedule).toHaveBeenCalledWith(4, { stintMin: 135 });
  });

  it('puts a refused value back and says why', async () => {
    api.updateSchedule = vi
      .fn()
      .mockRejectedValue(
        new ApiError(400, 'Bad request', 'invalid', 'Stint length must be 5 to 360'),
      );
    await mount();
    const input = byLabel<HTMLInputElement>('Stint length');
    input.value = '400';
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(byLabel<HTMLInputElement>('Stint length').value).toBe('120');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Stint length must be 5 to 360');
  });

  it('opens signup from the banner', async () => {
    await mount();
    await act(async () => button('Open signup').click());
    await settle();
    expect(api.setScheduleStatus).toHaveBeenCalledWith(4, 'signup_open');
    expect(host.textContent).toContain('Signup is open.');
  });

  it('asks before deleting, then goes back to the list', async () => {
    await mount();
    await act(async () => button('Delete').click());
    expect(host.querySelector('dialog[open]')?.textContent).toContain('cannot be undone');
    expect(api.deleteSchedule).not.toHaveBeenCalled();
    const confirm = [...host.querySelectorAll('dialog button')].find(
      (b) => b.textContent === 'Delete',
    )!;
    await act(async () => (confirm as HTMLButtonElement).click());
    await settle();
    expect(api.deleteSchedule).toHaveBeenCalledWith(4);
    expect(nav.route).toHaveBeenCalledWith('/schedule');
  });

  it('lists the slots by race clock without a start time', async () => {
    await mount();
    const slots = [...host.querySelectorAll('ol[aria-label="Slots"] > li')].map(
      (li) => li.querySelector('div')?.textContent,
    );
    expect(slots).toEqual(['1+0:00 – +2:00', '2+2:00 – +4:00', '3+4:00 – +6:00']);
    expect(host.textContent).toContain('3 stints cover the race.');
  });

  it('shows which slots break a rule, the caller’s in bold', async () => {
    api.getSchedule = vi.fn().mockResolvedValue(
      detail({
        maxStintsInRow: 1,
        positions: [
          { slotNo: 1, role: 'driver', userId: 1 },
          { slotNo: 2, role: 'driver', userId: 1 },
        ],
      }),
    );
    await mount();
    const rule = host.querySelector('#rule-maxStintsInRow')!;
    expect(rule.textContent).toContain('Broken on slots 1, 2.');
    expect([...rule.querySelectorAll('strong')].map((b) => b.textContent)).toEqual(['1', '2']);
    expect(host.querySelector('#rule-minStints')).not.toBe(null);
    expect(host.querySelector('#rule-minStints')?.textContent).not.toContain('Broken');
  });

  describe('confirmations', () => {
    const NAMED = { positions: [{ slotNo: 3, role: 'driver' as const, userId: 2 }] };
    const typeDuration = async (hours: string) => {
      const input = byLabel<HTMLInputElement>('Duration');
      input.value = hours;
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };

    it('asks before a shorter race clears names, and Cancel puts the field back', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(detail(NAMED));
      await mount();
      await typeDuration('4');
      expect(host.querySelector('dialog[open]')?.textContent).toContain(
        'This clears 1 name on slot 3.',
      );
      expect(api.updateSchedule).not.toHaveBeenCalled();
      await act(async () => button('Cancel').click());
      expect(host.querySelector('dialog[open]')).toBe(null);
      expect(byLabel<HTMLInputElement>('Duration').value).toBe('6');
      expect(api.updateSchedule).not.toHaveBeenCalled();
    });

    it('saves the shorter race once confirmed', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(detail(NAMED));
      await mount();
      await typeDuration('4');
      await act(async () => button('Clear them').click());
      await settle();
      expect(api.updateSchedule).toHaveBeenCalledWith(4, { durationMin: 240 });
      expect(host.querySelector('dialog[open]')).toBe(null);
    });

    it('saves a shorter race without asking when no name goes', async () => {
      await mount();
      await typeDuration('4');
      await settle();
      expect(host.querySelector('dialog[open]')).toBe(null);
      expect(api.updateSchedule).toHaveBeenCalledWith(4, { durationMin: 240 });
    });

    it('says how many positions removing a driver clears', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(
        detail({
          positions: [
            { slotNo: 1, role: 'driver', userId: 2 },
            { slotNo: 2, role: 'spotter', userId: 2 },
          ],
        }),
      );
      await mount();
      await act(async () => byLabel<HTMLButtonElement>('Remove Ben').click());
      expect(host.querySelector('dialog[open]')?.textContent).toContain(
        'This clears the 2 positions Ben holds.',
      );
      expect(api.removeScheduleMember).not.toHaveBeenCalled();
      const confirm = [...host.querySelectorAll('dialog button')].find(
        (b) => b.textContent === 'Remove',
      ) as HTMLButtonElement;
      await act(async () => confirm.click());
      await settle();
      expect(api.removeScheduleMember).toHaveBeenCalledWith(4, 2);
    });
  });

  it('lists the history by change group, newest first', async () => {
    api.listScheduleChanges = vi.fn().mockResolvedValue({
      groups: [
        group('9', {
          by: 'Ben',
          entries: [
            { scope: 'setup', kind: 'setting', target: 'durationMin', before: 360, after: 240 },
            { scope: 'plan', kind: 'position', target: 'slot:3:driver', before: 2, after: null },
          ],
        }),
        group('8'),
      ],
      next: null,
    });
    await mount();
    const lines = [...host.querySelectorAll('ul[aria-label="History"] > li')].map(
      (li) => li.textContent,
    );
    expect(lines[0]).toContain('Ben set the duration to 4 h, clearing 1 name');
    expect(lines[1]).toContain('Tom set the stint length to 1 h');
  });

  describe('history actions', () => {
    const position = {
      scope: 'plan' as const,
      kind: 'position' as const,
      target: 'slot:7:driver',
      before: 1,
      after: 2,
    };
    const lineOf = (text: string) =>
      [...host.querySelectorAll('ul[aria-label="History"] > li')].find((li) =>
        li.textContent?.includes(text),
      )!;

    it('undoes a group at once, without asking', async () => {
      api.listScheduleChanges = vi.fn().mockResolvedValue({
        groups: [group('9', { by: 'Ben', byUserId: 2, entries: [position] })],
        next: null,
      });
      await mount();
      const undo = [...lineOf('Ben').querySelectorAll('button')].find(
        (b) => b.textContent === 'Undo',
      )!;
      await act(async () => undo.click());
      await settle();
      expect(api.undoScheduleChange).toHaveBeenCalledWith(4, '9');
      expect(host.querySelector('dialog[open]')).toBe(null);
    });

    it('disables Undo with the reason when the server says no, and tags the caller’s overwritten change', async () => {
      api.listScheduleChanges = vi.fn().mockResolvedValue({
        groups: [
          group('9', {
            entries: [position],
            undo: { ok: false, reason: "Ben changed slot 7's driver after this. Undo that first." },
            overwrittenBy: [{ groupId: '10', by: 'Ben' }],
          }),
        ],
        next: null,
      });
      await mount();
      const line = lineOf('set the driver on slot 7');
      const undo = [...line.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!;
      expect(undo.disabled).toBe(true);
      expect(line.textContent).toContain(
        "Ben changed slot 7's driver after this. Undo that first.",
      );
      expect(line.textContent).toContain('Overwritten by Ben');
    });

    it('offers no Undo on a join, and asks before restoring', async () => {
      api.listScheduleChanges = vi.fn().mockResolvedValue({
        groups: [
          group('5', {
            entries: [
              { scope: 'setup', kind: 'member_joined', target: 'user:2', before: null, after: {} },
            ],
          }),
        ],
        next: null,
      });
      await mount();
      const line = lineOf('joined');
      expect([...line.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
        'Restore to here',
      ]);
      await act(async () => (line.querySelector('button') as HTMLButtonElement).click());
      expect(host.querySelector('dialog[open]')?.textContent).toContain('You can undo this.');
      expect(api.restoreSchedulePositions).not.toHaveBeenCalled();
      const confirm = [...host.querySelectorAll('dialog button')].find(
        (b) => b.textContent === 'Restore',
      ) as HTMLButtonElement;
      await act(async () => confirm.click());
      await settle();
      expect(api.restoreSchedulePositions).toHaveBeenCalledWith(4, '5');
    });
  });

  it('opens the copy it makes', async () => {
    await mount();
    await act(async () => button('Copy').click());
    await settle();
    expect(nav.route).toHaveBeenCalledWith('/schedule/9');
  });
});
