import '@tkottke90/theme-hexagon-tactical';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { ApiError } from '@/services/api';
import { detail, forecast, group, MEMBER_CAN, NO_LINK } from '@/testing/schedules';
import { SetupPage } from './setup-page';

const nav = vi.hoisted(() => ({ route: vi.fn(), query: {} as Record<string, string> }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/schedule/4', query: nav.query }),
  useRoute: () => ({ params: { id: '4' }, path: '', query: {} }),
}));
const live = vi.hoisted(() => ({ pickSchedule: vi.fn() }));
vi.mock('@/services/socket', () => ({ socket: live }));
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
  const setupEdit = () =>
    [...byLabel('Setup').querySelectorAll('button')].find((b) => b.textContent === 'Edit');

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    nav.route.mockReset();
    nav.query = {};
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
  });

  it('keeps Setup, the join link and the warnings on the left, and the team on the right', async () => {
    await mount();
    const columns = [...host.querySelector('main .grid')!.children];
    const [left, right] = [columns[0], columns[columns.length - 1]];
    const titles = (column: Element) =>
      [...column.querySelectorAll(':scope > section[aria-label]')].map((s) =>
        s.getAttribute('aria-label'),
      );
    expect(titles(left)).toEqual(['Setup', 'Session', 'Share with the team', 'Warnings']);
    expect(titles(right)).toEqual(['My availability & preferences', 'Team', 'History']);
  });

  it('summarises the setup and rules in one panel, with no Rules panel', async () => {
    await mount();
    const titles = [...host.querySelectorAll('section[aria-label]')].map((s) =>
      s.getAttribute('aria-label'),
    );
    expect(titles).not.toContain('Rules');
    // The team panels' warnings link to each rule, so every rule's anchor is in the Setup summary.
    for (const rule of ['maxStintsInRow', 'minRest', 'minStints', 'spotterIsDriver']) {
      expect(byLabel('Setup').querySelector(`#rule-${rule}`)).not.toBe(null);
    }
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
    expect(setupEdit()).toBeDefined();
    expect(host.querySelector('[role="group"][aria-label="Status"]')).not.toBe(null);
    await act(async () => button('Details').click());
    expect(byLabel('Remove Ben')).not.toBe(null);
    expect(button('Delete')).toBeDefined();
  });

  it('shows an invited driver the same page, read-only', async () => {
    api.getSchedule = vi.fn().mockResolvedValue(detail({ can: MEMBER_CAN }));
    await mount();
    expect(host.querySelector('h1')?.textContent).toBe('Daytona 24');
    expect(byLabel('Setup').textContent).toContain('Daytona road course');
    expect(setupEdit()).toBeUndefined();
    expect(host.querySelector('[role="group"][aria-label="Status"]')).toBe(null);
    await act(async () => button('Details').click());
    expect(host.querySelector('dialog[aria-label="Team"]')).not.toBe(null);
    expect(host.querySelector('[aria-label="Remove Ben"]')).toBe(null);
    expect(button('Delete')).toBeUndefined();
    expect(button('Open signup')).toBeUndefined();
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
    // The slot number and its times: the header's first two spans (a Pin button follows them).
    const slots = [...host.querySelectorAll('ol[aria-label="Slots"] > li')].map((li) =>
      [...li.querySelectorAll(':scope > div:first-child > span')]
        .slice(0, 2)
        .map((s) => s.textContent)
        .join(''),
    );
    expect(slots).toEqual(['1+0:00 – +2:00', '2+2:00 – +4:00', '3+4:00 – +6:00']);
    expect(host.textContent).toContain('3 stints cover the race');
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
    const rule = byLabel('Setup').querySelector('#rule-maxStintsInRow')!;
    expect(rule.textContent).toContain('Broken on slots 1, 2.');
    expect(
      [...rule.querySelectorAll('strong[aria-label$=", yours"]')].map((b) => b.textContent),
    ).toEqual(['1', '2']);
    expect(host.querySelector('#rule-minStints')).not.toBe(null);
    expect(host.querySelector('#rule-minStints')?.textContent).not.toContain('Broken');
  });

  describe('confirmations', () => {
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
      await act(async () => button('Details').click());
      await act(async () => byLabel<HTMLButtonElement>('Remove Ben').click());
      const ask = host.querySelector('dialog[aria-label="Remove Ben?"]')!;
      expect(ask.textContent).toContain('This clears the 2 positions Ben holds.');
      expect(api.removeScheduleMember).not.toHaveBeenCalled();
      const confirm = [...ask.querySelectorAll('button')].find(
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
      const line = lineOf('changed the driver on slot 7 from ');
      const undo = [...line.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!;
      expect(undo.disabled).toBe(true);
      expect(line.textContent).toContain(
        "Ben changed slot 7's driver after this. Undo that first.",
      );
      expect(line.textContent).toContain('Overwritten by Ben');
    });

    it('offers no Undo on a join, and leaves Restore to the drawer', async () => {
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
      expect(lineOf('joined').querySelectorAll('button')).toHaveLength(0);
    });
  });

  describe('the race lifecycle', () => {
    const linked = {
      ...NO_LINK,
      state: 'linked' as const,
      sessionBase: '9001',
      carIdx: 12,
      session: { key: '9001:2', track: 'Daytona', type: 'Race', running: false },
    };

    it('offers Go Live once linked, and leads to it from the banner when Final', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(detail({ status: 'final' }));
      await mount();
      expect(button('Go Live')).toBeUndefined();
      await act(async () => button('Link a session').click());
      expect(host.querySelector('dialog[aria-label="Link a session"]')).not.toBe(null);

      render(null, host);
      api.getSchedule = vi.fn().mockResolvedValue(detail({ status: 'final', link: linked }));
      api.goLiveSchedule = vi.fn().mockResolvedValue(detail({ status: 'live', link: linked }));
      await mount();
      const inHeader = [
        ...host.querySelectorAll<HTMLButtonElement>('[data-testid="sub-header"] button'),
      ].find((b) => b.textContent === 'Go Live')!;
      await act(async () => inHeader.click());
      await settle();
      expect(api.goLiveSchedule).toHaveBeenCalledWith(4);
    });

    it('names who is on track while the race runs (T2)', async () => {
      api.getSchedule = vi
        .fn()
        .mockResolvedValue(
          detail({ status: 'live', link: linked, can: { ...detail().can, setStatus: false } }),
        );
      api.getScheduleActuals = vi.fn().mockResolvedValue({
        ...NO_ACTUALS,
        session: '9001:2',
        currentDriver: { userId: 2, name: 'Ben' },
        periods: [
          {
            slotNo: 7,
            driver: { userId: 2, name: 'Ben' },
            startedAt: '2027-01-23T18:00:00.000Z',
            endedAt: null,
            laps: 3,
            stintNos: [9],
            running: true,
            affectedByGap: false,
            spotter: { driver: null, manual: null },
            manual: {},
            stints: [],
          },
        ],
      });
      await mount();
      expect(host.querySelector('[role="status"]')?.textContent).toContain(
        'On track: Ben (stint 7).',
      );
      expect(host.querySelector('section[aria-label="Race"]')).not.toBe(null);
    });

    it('says when the schedule is off plan, and where the ways to adjust are', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(detail({ status: 'live', link: linked }));
      api.getScheduleForecast = vi
        .fn()
        .mockResolvedValue(forecast({ plan: { ...forecast().plan, state: 'off', driftMin: 32 } }));
      await mount();
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        'Off plan. Behind plan +32 min. Ways to adjust are in the live view.Open live view',
      );
    });

    it('opens the live view on this schedule while live, before anyone is in the car too', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(detail({ status: 'live', link: linked }));
      await mount();
      expect(host.querySelector('[role="status"]')?.textContent).toContain('The linked session');
      await act(async () => button('Open live view').click());
      expect(live.pickSchedule).toHaveBeenCalledWith(4);
      expect(nav.route).toHaveBeenCalledWith('/race-control?view=schedule');
    });

    it('offers End race while live, which asks for the name', async () => {
      api.getSchedule = vi.fn().mockResolvedValue(
        detail({
          status: 'live',
          link: linked,
          can: { ...detail().can, setStatus: false, link: false, goLive: false, endRace: true },
        }),
      );
      await mount();
      await act(async () => button('End race').click());
      expect(host.querySelector('dialog[aria-label="End the race?"]')?.textContent).toContain(
        'Type Daytona 24 to confirm',
      );
    });
  });

  describe('after a generated plan is applied', () => {
    const applied = group('9', {
      action: 'generate',
      candidate: 'even',
      scope: 'plan',
      entries: [
        { scope: 'plan', kind: 'position', target: 'slot:1:driver', before: null, after: 1 },
      ],
    });

    it('says which plan went in, and undoes it', async () => {
      nav.query = { applied: 'even' };
      api.listScheduleChanges = vi.fn().mockResolvedValue({ groups: [applied], next: null });
      await mount();
      const notice = [...host.querySelectorAll('[role="status"]')].find((n) =>
        n.textContent?.includes('Plan applied'),
      )!;
      expect(notice.textContent).toContain('Plan applied: Most even laps.');
      const undo = [...notice.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!;
      await act(async () => undo.click());
      await settle();
      expect(api.undoScheduleChange).toHaveBeenCalledWith(4, '9');
      expect(nav.route).toHaveBeenCalledWith('/schedule/4', true);
    });

    it('shows nothing for an unknown candidate in the address', async () => {
      nav.query = { applied: 'best' };
      await mount();
      expect(host.textContent).not.toContain('Plan applied');
    });
  });

  it('opens the copy it makes', async () => {
    await mount();
    await act(async () => button('Copy').click());
    await settle();
    expect(nav.route).toHaveBeenCalledWith('/schedule/9');
  });
});
