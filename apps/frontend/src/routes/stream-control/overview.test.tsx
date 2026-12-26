import type {
  CameraPanelState,
  CameraSwitchRequest,
  CarState,
  DashboardDTO,
  HeroState,
  RaceState,
} from '@iracing-engineer/types';
import { signal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AllGroups } from '@/components/camera/camera-controls';
import type { LiveSnapshot } from '@/models/live-state.model';
import type { CameraSwitch, CameraSwitchResult } from '@/services/camera.service';
import { countRenders } from '@/testing/render-count';
import { StreamOverview } from './overview';

const feeds = vi.hoisted(() => ({
  race: null as unknown as Signal<LiveSnapshot<RaceState>>,
  dashboard: null as unknown as Signal<LiveSnapshot<DashboardDTO>>,
  cam: null as unknown as CameraSwitch,
  obs: null as unknown,
  shots: null as unknown,
}));
vi.mock('@/services/socket', async (actual) => ({
  ...(await actual<typeof import('@/services/socket')>()),
  socket: {
    scope: (await import('@preact/signals')).signal(null),
    subscribe: (channel: string, listener: (details: unknown) => void) => {
      const pushed = channel === 'shots' ? feeds.shots : feeds.obs;
      if (pushed) listener(pushed);
      return () => {};
    },
    request: vi.fn(),
  },
}));
vi.mock('@/services/race-control.service', () => ({
  useRaceState: () => feeds.race,
  useDashboard: () => feeds.dashboard,
}));
const requestUi = vi.hoisted(() => vi.fn());
vi.mock('@/services/camera.service', () => ({ useCameraSwitch: () => feeds.cam, requestUi }));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  return { useCurrentUser: () => signal(null), accountActions: { setPreferences: vi.fn() } };
});
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <div>
      <header>{subHeader}</header>
      <main>{children}</main>
    </div>
  ),
}));

function car(over: Partial<CarState>): CarState {
  return { carClassId: 1, status: 'racing', classPosition: 1, gapToLeader: 0, ...over } as CarState;
}

const FIELD = [
  car({
    carIdx: 12,
    carNumber: '12',
    driverName: 'Hansen',
    position: 1,
    classPosition: 1,
    gapToLeader: 0,
  }),
  car({
    carIdx: 7,
    carNumber: '7',
    driverName: 'Kottke',
    position: 2,
    classPosition: 2,
    gapToLeader: 2.4,
  }),
  car({
    carIdx: 22,
    carNumber: '22',
    driverName: 'Stone',
    position: 3,
    classPosition: 3,
    gapToLeader: 9.1,
    status: 'stopped',
  }),
];
const RACE = {
  session: {},
  field: Object.fromEntries(FIELD.map((c) => [c.carIdx, c])),
  hero: { ...FIELD[1] } as HeroState,
  signals: { activeBattles: [], gaps: [], pitWindowOpen: false },
} as unknown as RaceState;

function panel(over: Partial<CameraPanelState> = {}): CameraPanelState {
  return {
    available: true,
    reason: null,
    groups: [
      { group_num: 9, group_name: 'TV1' },
      { group_num: 14, group_name: 'Chase' },
      { group_num: 3, group_name: 'Gyro' },
    ],
    cars: [
      { carIdx: 12, carNumber: '12', driverName: 'Hansen', position: 1, isPlayer: false },
      { carIdx: 7, carNumber: '7', driverName: 'Kottke', position: 2, isPlayer: true },
      { carIdx: 22, carNumber: '22', driverName: 'Stone', position: 3, isPlayer: false },
    ],
    clients: [
      {
        clientId: 'rig-windows',
        platform: 'windows',
        available: true,
        reason: null,
        inCar: false,
        current: { carIdx: 7, carNumber: '7', group: 9, groupName: 'TV1', camera: 1 },
      },
    ],
    lastCommand: null,
    ...over,
  };
}

const ready = <T,>(data: T): LiveSnapshot<T> =>
  ({ data, status: 'ready', error: null, receivedAt: 1 }) as LiveSnapshot<T>;
const dashboardWith = (camera: CameraPanelState | null) =>
  ready({ camera, telemetry: { stale: false, liveAgeMs: 100 } } as unknown as DashboardDTO);

describe('StreamOverview', () => {
  let host: HTMLDivElement;
  let switchTo: ReturnType<typeof vi.fn<(r: CameraSwitchRequest) => Promise<CameraSwitchResult>>>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    switchTo = vi
      .fn<(r: CameraSwitchRequest) => Promise<CameraSwitchResult>>()
      .mockResolvedValue({ kind: 'no_reply' });
    feeds.cam = { pending: signal(null), result: signal(null), switchTo };
    feeds.obs = null;
    feeds.shots = null;
    feeds.race = signal(ready(RACE));
    feeds.dashboard = signal(dashboardWith(panel()));
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    localStorage.clear();
  });

  const mount = () => act(() => render(<StreamOverview />, host));
  const groupButtons = () =>
    [...host.querySelectorAll('[aria-label="Camera groups"] button')] as HTMLButtonElement[];
  const rows = () => [...host.querySelectorAll('ul[aria-label="Cars"] li')] as HTMLLIElement[];
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as
      | HTMLButtonElement
      | undefined;

  it('is the Overview page of Stream Control, with the live tag in the sub-header', () => {
    mount();
    expect(host.querySelector('nav a[aria-current="page"]')?.textContent).toBe('Overview');
    expect(host.querySelector('header [data-state]')).not.toBeNull();
  });

  const obsView = (online: boolean, configured = true) => {
    const lists = { scenes: ['Race Cam', 'Break'], transitions: ['Cut'] };
    return {
      lastResult: null,
      clients: [
        {
          clientId: 'c1',
          online,
          state: online
            ? {
                status: configured ? 'connected' : 'disabled',
                currentScene: 'Race Cam',
                currentTransition: 'Cut',
                transitionDurationMs: 300,
                ...lists,
              }
            : null,
          setup: configured ? { computerName: 'STREAM-PC', ...lists } : null,
        },
      ],
    };
  };
  const shotsView = {
    saved: [
      {
        id: 1,
        name: 'Pit stop',
        content: {
          obs: { scene: 'Break' },
          camera: { groupName: 'Chase', car: { role: 'us' } },
        },
      },
      { id: 2, name: 'Old', content: { obs: { scene: 'Gone' }, camera: null } },
    ],
    savedError: null,
    computers: { obs: null, camera: null },
    since: null,
    canGoBack: false,
  };
  const shots = () => host.querySelector('section[aria-label="Shots"]');
  const inShots = (name: string) =>
    [...shots()!.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;

  it('has no shots panel until OBS control is set up', () => {
    feeds.shots = shotsView;
    mount();
    expect(shots()).toBeNull();
  });

  it('lines a saved shot up without sending anything, and takes it on Take', async () => {
    const { socket } = await import('@/services/socket');
    const request = vi.mocked(socket.request);
    request.mockResolvedValue({
      obs: { ok: true, reason: null },
      camera: { ok: false, reason: 'The driver is in the car' },
    } as never);
    feeds.obs = obsView(true);
    feeds.shots = shotsView;
    mount();
    expect(shots()?.textContent).toContain('On air: Race Cam');
    expect(inShots('Take').disabled).toBe(true);
    expect(inShots('↩ Back').disabled).toBe(true);

    await act(async () => inShots('Pit stop').click());
    expect(request).not.toHaveBeenCalled();

    await act(async () => inShots('Take').click());
    expect(request).toHaveBeenCalledWith(
      'shots:take',
      {
        content: { obs: { scene: 'Break' }, camera: { groupName: 'Chase', car: { role: 'us' } } },
      },
      8000,
    );
    expect(shots()?.querySelector('[role="alert"]')?.textContent).toBe(
      'Camera: The driver is in the car',
    );
  });

  it('has no separate OBS panel, only the shots', () => {
    feeds.obs = obsView(true);
    feeds.shots = shotsView;
    mount();
    expect(host.querySelector('section[aria-label="OBS"]')).toBeNull();
    expect(shots()).not.toBeNull();
  });

  it('says why OBS is away and disables the scene, leaving the camera', () => {
    feeds.obs = obsView(false);
    feeds.shots = shotsView;
    mount();
    expect(shots()?.textContent).toContain('not connected');
    expect(shots()?.textContent).toContain('On air: —');
    const select = (label: string) =>
      [...shots()!.querySelectorAll('label')]
        .find((l) => l.textContent?.startsWith(label))!
        .querySelector('select')!;
    expect(select('Scene').disabled).toBe(true);
    expect(select('Camera').disabled).toBe(false);
  });

  it('marks a shot whose scene OBS no longer has', () => {
    feeds.obs = obsView(true);
    feeds.shots = shotsView;
    mount();
    expect(inShots('Old ⚠').title).toBe('No scene Gone in OBS');
  });

  it('shows every camera group as a button, the current one pressed', () => {
    mount();
    expect(groupButtons().map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['TV1', 'true'],
      ['Chase', 'false'],
      ['Gyro', 'false'],
    ]);
    expect(host.querySelector('select[aria-label="All camera groups"]')).toBeNull();
  });

  it('switches the car shown now to a group', async () => {
    mount();
    await act(async () => button('Gyro')!.click());
    expect(switchTo).toHaveBeenCalledWith({
      targetClientId: 'rig-windows',
      carNumber: '7',
      group: 3,
    });
  });

  it('lists each car with its position, gap to the leader and status', () => {
    mount();
    expect(rows().map((li) => li.textContent)).toEqual([
      'P1#12Hansen',
      'P2#7Us+2.4',
      'P3#22Stone+9.1STP',
    ]);
  });

  it('highlights the car the camera shows now', () => {
    mount();
    expect(rows().map((li) => li.hasAttribute('data-current'))).toEqual([false, true, false]);
  });

  it('switches to a car in the current group from its row', async () => {
    mount();
    await act(async () => rows()[2].querySelector('button')!.click());
    expect(switchTo).toHaveBeenCalledWith({
      targetClientId: 'rig-windows',
      carNumber: '22',
      group: 9,
    });
  });

  it('filters the cars by the search', async () => {
    mount();
    const search = host.querySelector('input[aria-label="Find a car"]') as HTMLInputElement;
    await act(async () => {
      search.value = 'sto';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(rows().map((li) => li.textContent)).toEqual(['P3#22Stone+9.1STP']);
  });

  it('switches to a quick target', async () => {
    mount();
    await act(async () => button('Leader')!.click());
    expect(switchTo).toHaveBeenCalledWith({
      targetClientId: 'rig-windows',
      carNumber: '12',
      group: 9,
    });
  });

  it('names what the camera shows now', () => {
    mount();
    expect(host.textContent).toContain('Now showing #7 Us · TV1');
  });

  it('shows why a switch failed under Now showing', () => {
    feeds.cam = {
      pending: signal(null),
      result: signal({
        kind: 'result',
        result: {
          id: 'c',
          targetClientId: 'rig-windows',
          outcome: 'driving',
          reason: null,
          carNumber: '7',
          group: 9,
          camera: 0,
          at: 1,
        },
      }),
      switchTo,
    };
    mount();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Driver is in the car');
  });

  it('disables the controls and gives the reason when no client is connected', () => {
    feeds.dashboard = signal(dashboardWith(null));
    mount();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('No racing client connected');
    expect(button('Us')?.disabled).toBe(true);
  });

  it('does not re-render the group buttons for a push that changes nothing', () => {
    mount();
    const renders = countRenders();
    act(() => {
      feeds.dashboard.value = dashboardWith(panel());
      feeds.race.value = ready({ ...RACE });
    });
    renders.restore();
    expect(renders.of(AllGroups)).toBe(0);
  });

  const uiButton = () => button('iRacing UI')!;

  it('disables the iRacing UI button while the client does not report its interface', () => {
    mount();
    expect(uiButton().disabled).toBe(true);
  });

  it('lights the iRacing UI button while the interface shows, and asks to hide it', async () => {
    const [client] = panel().clients;
    feeds.dashboard = signal(dashboardWith(panel({ clients: [{ ...client, uiVisible: true }] })));
    requestUi.mockResolvedValue({ kind: 'result', result: { outcome: 'timeout', reason: null } });
    mount();
    expect(uiButton().getAttribute('aria-pressed')).toBe('true');
    await act(async () => uiButton().click());
    expect(requestUi).toHaveBeenCalledWith({ targetClientId: 'rig-windows', visible: false });
    expect(host.textContent).toContain('No answer from');
  });
});
