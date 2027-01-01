import '@tkottke90/theme-hexagon-tactical';
import type { ScheduleDetail, SchedulePosition } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { ApiError } from '@/services/api';
import { detail, forecast, member, MEMBER_CAN } from '@/testing/schedules';
import { GeneratePage } from './generate-page';

const nav = vi.hoisted(() => ({ route: vi.fn() }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/schedule/4/generate', query: {} }),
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

const at = (slotNo: number, userId: number, role: 'driver' | 'spotter' = 'driver') =>
  ({ slotNo, role, userId }) satisfies SchedulePosition;

describe('GeneratePage', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;

  // The fixture is three two-hour slots and two members, Tom (the owner) and Ben, with no start time.
  const mount = async (d: ScheduleDetail = detail()) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    const quiet = { subscribe: () => () => {} };
    await act(() => render(<GeneratePage setup={new ScheduleSetup(4, api, quiet)} />, host));
    await settle();
  };
  const button = (text: string, within: ParentNode = host) =>
    [...within.querySelectorAll('button')].find((b) => b.textContent === text);
  const card = (title: string) => host.querySelector(`li[aria-label="${title}"]`)!;
  const preview = () =>
    [...host.querySelectorAll('section[aria-label]')].find((s) =>
      s.getAttribute('aria-label')?.startsWith('Preview'),
    );
  const click = async (el: Element | undefined | null) => {
    await act(async () => (el as HTMLButtonElement).click());
    await settle();
  };

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    nav.route.mockReset();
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
      applySchedulePlan: vi.fn().mockResolvedValue(detail()),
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

  it('shows three candidates with their figures, and previews the first', async () => {
    await mount();
    const titles = [...host.querySelectorAll('ul[aria-label="Candidates"] > li')].map((li) =>
      li.getAttribute('aria-label'),
    );
    expect(titles).toEqual(['Most even laps', 'Fewest warnings', 'Most preferences met']);
    expect(card('Most even laps').textContent).toContain('Laps spread, most to least');
    expect(host.textContent).toContain('3 stints of 120 min');
    expect(host.textContent).toContain(
      'Fills only the 6 open positions. The 0 named positions are kept',
    );
    expect(preview()?.getAttribute('aria-label')).toBe('Preview · Most even laps');
    expect(host.querySelector('[data-testid="sub-header"]')?.textContent).toContain('Generate');
  });

  it('previews another candidate', async () => {
    await mount();
    await click(button('Preview', card('Fewest warnings')));
    expect(preview()?.getAttribute('aria-label')).toBe('Preview · Fewest warnings');
  });

  it('offers regenerate to the owner only', async () => {
    await mount();
    expect(button('Regenerate everything')).toBeDefined();
    render(null, host);
    await mount(detail({ can: MEMBER_CAN }));
    expect(button('Regenerate everything')).toBeUndefined();
    expect(button('Apply', card('Most even laps'))).toBeDefined();
  });

  it('applies a candidate at once in fill mode, then goes back to the schedule', async () => {
    await mount();
    await click(button('Apply', card('Most even laps')));
    const [id, body] = (api.applySchedulePlan as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(id).toBe(4);
    expect(body).toMatchObject({ mode: 'fill', candidate: 'even', basedOn: '7' });
    expect(body.positions).toHaveLength(6);
    expect(nav.route).toHaveBeenCalledWith('/schedule/4?applied=even');
  });

  it('asks before regenerate replaces names, listing them', async () => {
    // Tom on every driver position: an even plan gives some of them to Ben.
    await mount(detail({ positions: [at(1, 1), at(2, 1), at(3, 1)] }));
    await click(button('Regenerate everything'));
    await click(button('Apply', card('Most even laps')));
    const ask = host.querySelector('dialog[open][aria-label^="Replace"]')!;
    expect(ask.textContent).toContain('Slot');
    expect(ask.textContent).toContain('Tom');
    expect(api.applySchedulePlan).not.toHaveBeenCalled();
    await click(button('Apply', ask));
    expect((api.applySchedulePlan as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      mode: 'regenerate',
      candidate: 'even',
    });
  });

  it('fetches the plan again and says why when Apply is refused', async () => {
    api.applySchedulePlan = vi
      .fn()
      .mockRejectedValue(
        new ApiError(
          409,
          'Conflict',
          'conflict',
          'The plan changed since these candidates were made.',
        ),
      );
    await mount();
    await click(button('Apply', card('Most even laps')));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'The plan changed since these candidates were made.',
    );
    expect(api.getSchedule).toHaveBeenCalledTimes(2);
    expect(nav.route).not.toHaveBeenCalled();
  });

  it('keeps pinned slots, and has nothing to fill when only pinned slots are open', async () => {
    const named = [1, 2].flatMap((n) => [at(n, 1), at(n, 2, 'spotter')]);
    await mount(detail({ positions: named, pins: [3] }));
    expect(host.textContent).toContain('1 pinned slot is kept as it is.');
    expect(host.textContent).toContain('Every position is named. Nothing to fill.');
  });

  it('has nothing to fill when every position is named', async () => {
    const all = [1, 2, 3].flatMap((n) => [at(n, 1), at(n, 2, 'spotter')]);
    await mount(detail({ positions: all }));
    expect(host.textContent).toContain('Every position is named. Nothing to fill.');
    expect(host.querySelector('ul[aria-label="Candidates"]')).toBe(null);
  });

  it('names the positions nobody can take', async () => {
    const away = {
      '2027-01-23T14:00:00.000Z': 'hard' as const,
      '2027-01-23T15:00:00.000Z': 'hard' as const,
    };
    await mount(
      detail({
        startsAt: '2027-01-23T12:00:00Z',
        members: [
          member({ userId: 1, name: 'Tom', colour: '#60a5fa', owner: true, availability: away }),
          member({ userId: 2, name: 'Ben', colour: '#fb923c', availability: away }),
        ],
      }),
    );
    const none = host.querySelector('[aria-label="No plan"]')!;
    expect(none.textContent).toContain('No plan can fill every position.');
    expect(none.textContent).toContain('Slot 2');
    expect(none.textContent).toContain('driver: nobody is available.');
  });

  it('is off once the race is live', async () => {
    await mount(
      detail({ status: 'live', can: { ...detail().can, generate: false, regenerate: false } }),
    );
    expect(host.textContent).toContain('Generation is off while the schedule is Live.');
    expect(host.querySelector('ul[aria-label="Candidates"]')).toBe(null);
  });
});
