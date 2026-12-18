import type {
  CameraPanelState,
  CameraSwitchRequest,
  CarState,
  HeroState,
  RaceState,
} from '@iracing-engineer/types';
import { signal, type Signal } from '@preact/signals';
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { ApiError } from '@/services/api';
import type { CameraSwitch, CameraSwitchResult } from '@/services/camera.service';
import { CameraDrawer } from './camera-drawer';

const cam = vi.hoisted(() => ({
  state: null as unknown as CameraSwitch,
}));
vi.mock('@/services/camera.service', () => ({ useCameraSwitch: () => cam.state }));
const account = vi.hoisted(() => ({
  user: null as unknown as Signal<User | null>,
  setPreferences: vi.fn(),
}));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  account.user = signal<User | null>(null);
  return {
    useCurrentUser: () => account.user,
    accountActions: { setPreferences: account.setPreferences },
  };
});
// The player's own tests cover playback; here it only has to show the saved URL.
vi.mock('@/components/camera/hls-player', () => ({
  HlsPlayer: ({ url, actions }: { url: string; actions?: ComponentChildren }) => (
    <div>
      <video data-url={url} />
      {actions}
    </div>
  ),
}));

function car(over: Partial<CarState>): CarState {
  return {
    carClassId: 1,
    status: 'racing',
    position: 1,
    classPosition: 1,
    gapToLeader: 0,
    ...over,
  } as CarState;
}

const FIELD = [
  car({ carIdx: 12, carNumber: '12', driverName: 'Hansen', position: 1, classPosition: 1 }),
  car({
    carIdx: 7,
    carNumber: '7',
    driverName: 'Kottke',
    position: 2,
    classPosition: 2,
    gapToLeader: 2,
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
    switchTo = vi
      .fn<(r: CameraSwitchRequest) => Promise<CameraSwitchResult>>()
      .mockResolvedValue({ kind: 'no_reply' });
    cam.state = { pending: signal(null), result: signal(null), switchTo };
    account.user.value = new User({ sub: 's', displayName: 'Jane', email: null });
    // The server answers with the user; the account's URL is what was sent.
    account.setPreferences
      .mockReset()
      .mockImplementation(async (patch: { streaming: { url: string | null } }) => {
        const next = new User({
          sub: 's',
          displayName: 'Jane',
          email: null,
          preferences: { streaming: { url: patch.streaming.url } },
        });
        account.user.value = next;
        return next;
      });
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    localStorage.clear();
  });

  const mount = (camera: CameraPanelState | null = panel(), open = true) =>
    render(
      <CameraDrawer open={open} onClose={onClose} race={signal(RACE)} camera={signal(camera)} />,
      host,
    );
  const drawer = () => host.querySelector('dialog[aria-label="Camera"]');
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as
      | HTMLButtonElement
      | undefined;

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
    expect(switchTo).toHaveBeenCalledWith({
      targetClientId: 'rig-windows',
      carNumber: '12',
      group: 9,
    });
  });

  it('disables a quick target with no car', () => {
    mount();
    expect(button('Behind')?.disabled).toBe(true);
    expect(button('Ahead')?.disabled).toBe(false);
  });

  it('switches to a car picked from the list', async () => {
    mount();
    const row = [...host.querySelectorAll('ul[aria-label="Cars"] button')].find((b) =>
      b.textContent?.includes('Hansen'),
    );
    await act(async () => (row as HTMLButtonElement).click());
    expect(switchTo).toHaveBeenCalledWith({
      targetClientId: 'rig-windows',
      carNumber: '12',
      group: 9,
    });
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
    cam.state = {
      pending: signal({ targetClientId: 'rig-windows', carNumber: '12', group: 9 }),
      result: signal(null),
      switchTo,
    };
    mount();
    expect(button('Us')?.disabled).toBe(true);
    expect((host.querySelector('ul[aria-label="Cars"] button') as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('shows the outcome of the last switch', () => {
    cam.state = {
      pending: signal(null),
      result: signal<CameraSwitchResult | null>({
        kind: 'result',
        result: {
          id: 'c',
          targetClientId: 'rig-windows',
          outcome: 'driving',
          reason: null,
          carNumber: '12',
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

  it('remembers a group after a switch to it is applied', async () => {
    switchTo.mockResolvedValue({
      kind: 'result',
      result: {
        id: 'c',
        targetClientId: 'rig-windows',
        outcome: 'applied',
        reason: null,
        carNumber: '7',
        group: 14,
        camera: 0,
        at: 1,
      },
    });
    mount();
    const all = host.querySelector('select[aria-label="All camera groups"]') as HTMLSelectElement;
    await act(async () => {
      all.value = '14';
      all.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(switchTo).toHaveBeenCalledWith({
      targetClientId: 'rig-windows',
      carNumber: '7',
      group: 14,
    });
    expect(JSON.parse(localStorage.getItem('iengineer.camera.recent-groups') ?? '[]')).toEqual([
      14,
    ]);
  });

  describe('switch feedback', () => {
    const nowShowing = () =>
      [...host.querySelectorAll('p')].find((p) => p.textContent?.startsWith('Now showing'));
    const value = () => nowShowing()?.querySelector('.font-semibold') as HTMLElement;
    const applied = (carNumber: string, group: number): CameraSwitchResult => ({
      kind: 'result',
      result: {
        id: 'c',
        targetClientId: 'rig-windows',
        outcome: 'applied',
        reason: null,
        carNumber,
        group,
        camera: 0,
        at: 1,
      },
    });
    const withCurrent = (carNumber: string, carIdx: number, group: number, groupName: string) =>
      panel({
        clients: [
          { ...panel().clients[0], current: { carIdx, carNumber, group, groupName, camera: 1 } },
        ],
      });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not flash Now showing when the drawer opens', () => {
      mount();
      expect(value().textContent).toBe('#7 Us · TV1');
      expect(value().hasAttribute('data-flash')).toBe(false);
    });

    it('does not flash Now showing when the first camera arrives', () => {
      const camera = signal<CameraPanelState | null>(
        panel({ clients: [{ ...panel().clients[0], current: null }] }),
      );
      act(() =>
        render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host),
      );
      expect(value().textContent).toBe('—');

      act(() => {
        camera.value = panel();
      });

      expect(value().textContent).toBe('#7 Us · TV1');
      expect(value().hasAttribute('data-flash')).toBe(false);
    });

    it('flashes Now showing with a new element when the camera changes', () => {
      const camera = signal<CameraPanelState | null>(panel());
      act(() =>
        render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host),
      );
      const before = value();

      act(() => {
        camera.value = withCurrent('12', 12, 14, 'Chase');
      });

      expect(value().textContent).toBe('#12 Hansen · Chase');
      expect(value().hasAttribute('data-flash')).toBe(true);
      expect(value()).not.toBe(before);
    });

    it('does not flash again when a push leaves the camera as it was', () => {
      const camera = signal<CameraPanelState | null>(panel());
      act(() =>
        render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host),
      );
      act(() => {
        camera.value = withCurrent('12', 12, 14, 'Chase');
      });
      const flashed = value();

      act(() => {
        camera.value = withCurrent('12', 12, 14, 'Chase');
      });

      expect(value()).toBe(flashed);
    });

    it('puts the failure line directly under Now showing', () => {
      mount(null);
      expect(nowShowing()?.nextElementSibling?.getAttribute('role')).toBe('status');
      expect(nowShowing()?.nextElementSibling?.textContent).toBe('No racing client connected');
    });

    it('shows no line after an applied switch', () => {
      cam.state = { pending: signal(null), result: signal(applied('7', 9)), switchTo };
      mount();
      expect(host.querySelector('[role="status"]')).toBeNull();
    });

    it('says iRacing did not follow when the camera has not moved 3 s after an applied switch', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      switchTo.mockResolvedValue(applied('12', 9));
      mount();
      await act(async () => button('Leader')!.click());

      act(() => {
        vi.advanceTimersByTime(2_999);
      });
      expect(host.querySelector('[role="status"]')).toBeNull();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        'Racing PC applied it, but iRacing still shows #7 Us · TV1',
      );
    });

    it('says nothing when the camera follows an applied switch in time', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      switchTo.mockResolvedValue(applied('12', 9));
      const camera = signal<CameraPanelState | null>(panel());
      act(() =>
        render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host),
      );
      await act(async () => button('Leader')!.click());

      act(() => {
        camera.value = withCurrent('12', 12, 9, 'TV1');
      });
      act(() => {
        vi.advanceTimersByTime(3_000);
      });

      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(value().textContent).toBe('#12 Hansen · TV1');
    });

    it('stops the check when the drawer closes', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      switchTo.mockResolvedValue(applied('12', 9));
      mount();
      await act(async () => button('Leader')!.click());
      act(() => mount(panel(), false));
      act(() => mount(panel(), true));
      act(() => {
        vi.advanceTimersByTime(3_000);
      });

      expect(host.querySelector('[role="status"]')).toBeNull();
    });
  });

  describe('group dropdown', () => {
    /** Counts writes to the value of the dropdown and its options, as Preact makes them. */
    function countValueWrites(select: HTMLSelectElement) {
      const writes = { select: 0, options: 0 };
      const wrap = (el: HTMLElement, proto: object, key: 'select' | 'options') => {
        const d = Object.getOwnPropertyDescriptor(proto, 'value')!;
        Object.defineProperty(el, 'value', {
          configurable: true,
          get() {
            return d.get!.call(this);
          },
          set(v: string) {
            writes[key]++;
            d.set!.call(this, v);
          },
        });
      };
      wrap(select, HTMLSelectElement.prototype, 'select');
      for (const option of select.options) wrap(option, HTMLOptionElement.prototype, 'options');
      return writes;
    }

    it('is not rewritten by pushes that change nothing', () => {
      const camera = signal<CameraPanelState | null>(panel());
      act(() =>
        render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host),
      );
      const select = host.querySelector(
        'select[aria-label="All camera groups"]',
      ) as HTMLSelectElement;
      const writes = countValueWrites(select);

      act(() => {
        camera.value = panel();
      });
      act(() => {
        camera.value = panel();
      });

      expect(writes).toEqual({ select: 0, options: 0 });
      expect(select.value).toBe('9');
    });

    it('follows the camera when its group changes', () => {
      const camera = signal<CameraPanelState | null>(panel());
      act(() =>
        render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host),
      );
      const select = host.querySelector(
        'select[aria-label="All camera groups"]',
      ) as HTMLSelectElement;
      const writes = countValueWrites(select);

      const client = {
        ...panel().clients[0],
        current: { carIdx: 7, carNumber: '7', group: 14, groupName: 'Chase', camera: 1 },
      };
      act(() => {
        camera.value = panel({ clients: [client] });
      });

      expect(writes.select).toBe(1);
      expect(select.value).toBe('14');
    });
  });

  it('disables switching and shows the reason when the client cannot take a command', () => {
    const client = {
      ...panel().clients[0],
      available: false,
      reason: 'Camera control is off on this PC',
    };
    mount(panel({ available: false, reason: 'No client can switch', clients: [client] }));
    expect(button('Us')?.disabled).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'Camera control is off on this PC',
    );
  });

  it('says no client is connected without a camera panel', () => {
    mount(null);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('No racing client connected');
  });

  it('offers a client picker only with more than one client', () => {
    const camera = signal<CameraPanelState | null>(panel());
    act(() =>
      render(<CameraDrawer open onClose={onClose} race={signal(RACE)} camera={camera} />, host),
    );
    expect(host.querySelector('select:not([aria-label])')).toBeNull();
    const second = { ...panel().clients[0], clientId: 'rig-team-b' };
    act(() => {
      camera.value = panel({ clients: [...panel().clients, second] });
    });
    expect([...host.querySelectorAll('option')].map((o) => o.textContent)).toContain(
      'Racing PC rig-te',
    );
  });

  describe('stream', () => {
    const submit = async (url: string, browserOnly?: boolean) => {
      const field = host.querySelector('input[name="stream-url"]') as HTMLInputElement;
      const only = host.querySelector('input[name="browser-only"]') as HTMLInputElement;
      await act(async () => {
        field.value = url;
        if (browserOnly !== undefined) only.checked = browserOnly;
        field.form!.requestSubmit();
      });
      await act(async () => await new Promise((r) => setTimeout(r, 0)));
    };
    const openSettings = () =>
      act(async () =>
        (host.querySelector('button[aria-label="Stream settings"]') as HTMLButtonElement).click(),
      );
    const withAccountUrl = (url: string) =>
      (account.user.value = new User({
        sub: 's',
        displayName: 'Jane',
        email: null,
        preferences: { streaming: { url } },
      }));

    it('saves a new stream to the account and plays it', async () => {
      mount();
      await act(async () => button('Set up a stream')!.click());
      await submit('https://hub.lan/race');

      expect(account.setPreferences).toHaveBeenCalledWith({
        streaming: { url: 'https://hub.lan/race' },
      });
      expect(host.querySelector('video')?.dataset.url).toBe('https://hub.lan/race');
      expect(localStorage.getItem('iengineer.camera.stream-url')).toBeNull();
    });

    it("plays the account's stream", () => {
      withAccountUrl('https://hub.lan/account.m3u8');
      mount();

      expect(host.querySelector('video')?.dataset.url).toBe('https://hub.lan/account.m3u8');
      expect(host.textContent).not.toContain('this browser');
    });

    it("plays this browser's own stream over the account's, tagged", () => {
      withAccountUrl('https://hub.lan/account.m3u8');
      localStorage.setItem('iengineer.camera.stream-url', 'http://192.168.1.20/live.m3u8');
      mount();

      expect(host.querySelector('video')?.dataset.url).toBe('http://192.168.1.20/live.m3u8');
      expect(host.textContent).toContain('this browser');
    });

    it('saves for this browser only when asked', async () => {
      withAccountUrl('https://hub.lan/account.m3u8');
      mount();
      await openSettings();
      await submit('http://192.168.1.20/live.m3u8', true);

      expect(account.setPreferences).not.toHaveBeenCalled();
      expect(localStorage.getItem('iengineer.camera.stream-url')).toBe(
        'http://192.168.1.20/live.m3u8',
      );
      expect(host.querySelector('video')?.dataset.url).toBe('http://192.168.1.20/live.m3u8');
    });

    it("ticks Only this browser when this browser's own is playing", async () => {
      localStorage.setItem('iengineer.camera.stream-url', 'http://192.168.1.20/live.m3u8');
      mount();
      await openSettings();

      expect((host.querySelector('input[name="browser-only"]') as HTMLInputElement).checked).toBe(
        true,
      );
    });

    it("drops this browser's own when saving to the account", async () => {
      localStorage.setItem('iengineer.camera.stream-url', 'http://192.168.1.20/live.m3u8');
      mount();
      await openSettings();
      await submit('https://hub.lan/other.m3u8', false);

      expect(account.setPreferences).toHaveBeenCalledWith({
        streaming: { url: 'https://hub.lan/other.m3u8' },
      });
      expect(localStorage.getItem('iengineer.camera.stream-url')).toBeNull();
      expect(host.querySelector('video')?.dataset.url).toBe('https://hub.lan/other.m3u8');
    });

    it('says what went wrong when the account cannot be saved, and keeps the form', async () => {
      account.setPreferences.mockRejectedValue(new ApiError(500, 'down'));
      mount();
      await act(async () => button('Set up a stream')!.click());
      await submit('https://hub.lan/race');

      expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the server");
      expect(host.querySelector('form[aria-label="Stream settings"]')).not.toBeNull();
    });

    it('says the URL plays in every browser unless one has its own', async () => {
      mount();
      await act(async () => button('Set up a stream')!.click());

      expect(host.textContent).toContain(
        'An HLS stream URL (.m3u8), played in every browser you sign in to unless one has its own.',
      );
    });

    it('refuses a URL that is not http or https', async () => {
      mount();
      await act(async () => button('Set up a stream')!.click());
      await submit('javascript:alert(1)');

      expect(host.textContent).toContain('Enter an http or https URL');
      expect(host.querySelector('video')).toBeNull();
      expect(account.setPreferences).not.toHaveBeenCalled();
    });

    it("removes this browser's own, falling back to the account's", async () => {
      withAccountUrl('https://hub.lan/account.m3u8');
      localStorage.setItem('iengineer.camera.stream-url', 'http://192.168.1.20/live.m3u8');
      mount();
      await openSettings();
      await act(async () => button('Remove')!.click());
      await act(async () => await new Promise((r) => setTimeout(r, 0)));

      expect(localStorage.getItem('iengineer.camera.stream-url')).toBeNull();
      expect(account.setPreferences).not.toHaveBeenCalled();
      expect(host.querySelector('video')?.dataset.url).toBe('https://hub.lan/account.m3u8');
    });

    it("removes the account's stream", async () => {
      withAccountUrl('https://hub.lan/account.m3u8');
      mount();
      await openSettings();
      await act(async () => button('Remove')!.click());
      await act(async () => await new Promise((r) => setTimeout(r, 0)));

      expect(account.setPreferences).toHaveBeenCalledWith({ streaming: { url: null } });
      expect(host.querySelector('video')).toBeNull();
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
});
