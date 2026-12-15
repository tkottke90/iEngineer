import type { CameraPanelState, CameraSwitchRequest, CarState, HeroState, RaceState } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CameraSwitch, CameraSwitchResult } from '@/services/camera.service';
import { countRenders } from '@/testing/render-count';
import { CameraDrawer, CarRowBody } from './camera-drawer';

const cam = vi.hoisted(() => ({
  state: null as unknown as CameraSwitch,
}));
vi.mock('@/services/camera.service', () => ({ useCameraSwitch: () => cam.state }));

function car(over: Partial<CarState>): CarState {
  return { carClassId: 1, status: 'racing', position: 1, classPosition: 1, gapToLeader: 0, ...over } as CarState;
}

const FIELD = [
  car({ carIdx: 12, carNumber: '12', driverName: 'Hansen', position: 1, classPosition: 1 }),
  car({ carIdx: 7, carNumber: '7', driverName: 'Kottke', position: 2, classPosition: 2, gapToLeader: 2 }),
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
    ],
    cars: [
      { carIdx: 12, carNumber: '12', driverName: 'Hansen', position: 1, isPlayer: false },
      { carIdx: 7, carNumber: '7', driverName: 'Kottke', position: 2, isPlayer: true },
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

describe('CameraDrawer', () => {
  const host = document.createElement('div');
  let onClose: ReturnType<typeof vi.fn<() => void>>;
  let switchTo: ReturnType<typeof vi.fn<(r: CameraSwitchRequest) => Promise<CameraSwitchResult>>>;

  beforeEach(() => {
    document.body.appendChild(host);
    onClose = vi.fn<() => void>();
    switchTo = vi.fn<(r: CameraSwitchRequest) => Promise<CameraSwitchResult>>().mockResolvedValue({ kind: 'no_reply' });
    cam.state = { pending: signal(null), result: signal(null), switchTo };
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    localStorage.clear();
  });

  const mount = (camera: CameraPanelState | null = panel(), open = true) =>
    render(<CameraDrawer open={open} onClose={onClose} race={signal(RACE)} camera={signal(camera)} />, host);
  const drawer = () => host.querySelector('[role="dialog"][aria-label="Camera"]');
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement | undefined;

  it('renders nothing while closed', () => {
    mount(panel(), false);
    expect(drawer()).toBeNull();
  });

  it('names the client and what its camera shows now', () => {
    mount();
    expect(drawer()?.textContent).toContain('Racing PC · Ready');
    expect(drawer()?.textContent).toContain('Now showing #7 Us · TV1');
  });

  it('switches to a quick target with the group shown now', async () => {
    mount();
    await act(async () => button('Ahead')!.click());
    expect(switchTo).toHaveBeenCalledWith({ targetClientId: 'rig-windows', carNumber: '12', group: 9 });
  });

  it('disables a quick target with no car', () => {
    mount();
    expect(button('Behind')?.disabled).toBe(true);
    expect(button('Ahead')?.disabled).toBe(false);
  });

  it('switches to a car picked from the list', async () => {
    mount();
    const row = [...host.querySelectorAll('ul[aria-label="Cars"] button')].find((b) => b.textContent?.includes('Hansen'));
    await act(async () => (row as HTMLButtonElement).click());
    expect(switchTo).toHaveBeenCalledWith({ targetClientId: 'rig-windows', carNumber: '12', group: 9 });
  });

  it('filters the car list by the search', async () => {
    mount();
    const search = host.querySelector('input[aria-label="Find a car"]') as HTMLInputElement;
    await act(async () => {
      search.value = 'han';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('ul[aria-label="Cars"] li')).toHaveLength(1);
  });

  it('disables every switching control while a switch is in flight', () => {
    cam.state = { pending: signal({ targetClientId: 'rig-windows', carNumber: '12', group: 9 }), result: signal(null), switchTo };
    mount();
    expect(button('Us')?.disabled).toBe(true);
    expect((host.querySelector('ul[aria-label="Cars"] button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the outcome of the last switch', () => {
    cam.state = {
      pending: signal(null),
      result: signal<CameraSwitchResult | null>({
        kind: 'result',
        result: { id: 'c', targetClientId: 'rig-windows', outcome: 'driving', reason: null, carNumber: '12', group: 9, camera: 0, at: 1 },
      }),
      switchTo,
    };
    mount();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Driver is in the car');
  });

  it('remembers a group after a switch to it is applied', async () => {
    switchTo.mockResolvedValue({
      kind: 'result',
      result: { id: 'c', targetClientId: 'rig-windows', outcome: 'applied', reason: null, carNumber: '7', group: 14, camera: 0, at: 1 },
    });
    mount();
    const all = host.querySelector('select[aria-label="All camera groups"]') as HTMLSelectElement;
    await act(async () => {
      all.value = '14';
      all.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(switchTo).toHaveBeenCalledWith({ targetClientId: 'rig-windows', carNumber: '7', group: 14 });
    expect(JSON.parse(localStorage.getItem('iengineer.camera.recent-groups') ?? '[]')).toEqual([14]);
  });

  it('disables switching and shows the reason when the client cannot take a command', () => {
    const client = { ...panel().clients[0], available: false, reason: 'Camera control is off on this PC' };
    mount(panel({ available: false, reason: 'No client can switch', clients: [client] }));
    expect(button('Us')?.disabled).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Camera control is off on this PC');
  });

  it('says no client is connected without a camera panel', () => {
    mount(null);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('No racing client connected');
  });

  it('offers a client picker only with more than one client', () => {
    const camera = signal<CameraPanelState | null>(panel());
    act(() => render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host));
    expect(host.querySelector('select:not([aria-label])')).toBeNull();
    const second = { ...panel().clients[0], clientId: 'rig-team-b' };
    act(() => {
      camera.value = panel({ clients: [...panel().clients, second] });
    });
    expect([...host.querySelectorAll('option')].map((o) => o.textContent)).toContain('Racing PC rig-te');
  });

  describe('stream', () => {
    const submit = async (url: string) => {
      const field = host.querySelector('input[name="stream-url"]') as HTMLInputElement;
      await act(async () => {
        field.value = url;
        field.form!.requestSubmit();
      });
    };

    it('offers to set up a stream, and shows it once saved', async () => {
      mount();
      await act(async () => button('Set up a stream')!.click());
      await submit('https://hub.lan/race');
      expect(host.querySelector('iframe')?.getAttribute('src')).toBe('https://hub.lan/race');
      expect(localStorage.getItem('iengineer.camera.stream-url')).toBe('https://hub.lan/race');
    });

    it('refuses a URL that is not http or https', async () => {
      mount();
      await act(async () => button('Set up a stream')!.click());
      await submit('javascript:alert(1)');
      expect(host.textContent).toContain('Enter an http or https URL');
      expect(host.querySelector('iframe')).toBeNull();
    });

    it('removes the stream from its settings', async () => {
      localStorage.setItem('iengineer.camera.stream-url', 'https://hub.lan/race');
      mount();
      await act(async () => (host.querySelector('button[aria-label="Stream settings"]') as HTMLButtonElement).click());
      await act(async () => button('Remove')!.click());
      expect(host.querySelector('iframe')).toBeNull();
      expect(localStorage.getItem('iengineer.camera.stream-url')).toBeNull();
    });
  });

  it('closes on Escape', () => {
    act(() => mount());
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes from its close button', () => {
    mount();
    (host.querySelector('button[aria-label="Close camera"]') as HTMLButtonElement).click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  describe('car rows', () => {
    const open = () => {
      const camera = signal<CameraPanelState | null>(panel());
      act(() => render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host));
      return camera;
    };

    it('renders no car row for a push with the same cars', () => {
      const camera = open();
      const renders = countRenders();
      act(() => {
        camera.value = panel();
      });
      renders.restore();
      expect(renders.of(CarRowBody)).toBe(0);
    });

    it('renders only the pressed row while its switch is in flight', async () => {
      switchTo.mockReturnValue(new Promise(() => {}));
      open();
      const renders = countRenders();
      const row = [...host.querySelectorAll('ul[aria-label="Cars"] button')].find((b) => b.textContent?.includes('Hansen'));
      await act(async () => (row as HTMLButtonElement).click());
      renders.restore();
      expect(row?.textContent).toContain('Switching…');
      expect(renders.of(CarRowBody)).toBe(1);
    });
  });
});

