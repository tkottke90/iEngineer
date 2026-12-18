import '@tkottke90/theme-hexagon-tactical';
import type { Signal } from '@preact/signals';
import type { ThemeInput } from '@tkottke90/theme-hexagon-tactical';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { ApiError } from '@/services/api';

const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
const account = vi.hoisted(() => ({ rename: vi.fn(), setPreferences: vi.fn() }));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/preferences/streaming', query: {}, route: vi.fn() }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <div>
      {subHeader}
      {children}
    </div>
  ),
}));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  current.user = signal<User | null>(null);
  return { useCurrentUser: () => current.user, accountActions: account, iracingActions: {} };
});

const { StreamingPage } = await import('./streaming-page');

const userWith = (streaming: { enabled?: boolean; url?: string | null }) =>
  new User({ sub: 's', displayName: 'Jane', email: null, preferences: { streaming } });

describe('StreamingPage', () => {
  const host = document.createElement('div');
  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
  const mount = () => act(() => render(<StreamingPage />, host));
  const toggle = () =>
    host.querySelector('theme-input[aria-label="Streaming features"]') as ThemeInput;
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
  const typeUrl = (value: string) =>
    act(() => {
      const input = host.querySelector<HTMLInputElement>('input[name="stream-url"]')!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const flip = async () => {
    await toggle().updateComplete;
    await act(async () => toggle().click());
    await settle();
  };

  beforeEach(() => {
    document.body.appendChild(host);
    localStorage.clear();
    current.user.value = userWith({});
    account.setPreferences.mockReset().mockImplementation(async (patch: { streaming: object }) => {
      const next = userWith({ ...current.user.value!.preferences.streaming, ...patch.streaming });
      current.user.value = next;
      return next;
    });
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    localStorage.clear();
  });

  it('shows the switch on when streaming is on', async () => {
    mount();
    await toggle().updateComplete;

    expect(toggle().checked).toBe(true);
    expect(host.textContent).toContain(
      'Off hides Stream Control from the menus and the camera drawer in Race Control.',
    );
  });

  it('saves turning streaming off at once', async () => {
    mount();

    await flip();

    expect(account.setPreferences).toHaveBeenCalledWith({ streaming: { enabled: false } });
    expect(current.user.value?.preferences.streaming.enabled).toBe(false);
  });

  it('puts the switch back and says why when the save fails', async () => {
    account.setPreferences.mockRejectedValue(new ApiError(500, 'down'));
    mount();

    await flip();

    expect(toggle().checked).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });

  it("saves the account's stream URL", async () => {
    mount();
    typeUrl('https://hub.lan/live.m3u8');

    await act(async () => {
      button('Save').click();
    });
    await settle();

    expect(account.setPreferences).toHaveBeenCalledWith({
      streaming: { url: 'https://hub.lan/live.m3u8' },
    });
  });

  it('refuses a URL that is not http or https', async () => {
    mount();
    typeUrl('rtmp://hub.lan/live');

    await act(async () => {
      button('Save').click();
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Enter an http or https URL');
    expect(account.setPreferences).not.toHaveBeenCalled();
  });

  it("clears the account's stream URL", async () => {
    current.user.value = userWith({ url: 'https://hub.lan/live.m3u8' });
    mount();

    await act(async () => {
      button('Clear').click();
    });
    await settle();

    expect(account.setPreferences).toHaveBeenCalledWith({ streaming: { url: null } });
  });

  it("shows this browser's own URL and goes back to the account's", () => {
    localStorage.setItem('iengineer.camera.stream-url', 'http://192.168.1.20/live.m3u8');
    mount();

    expect(host.textContent).toContain('This browser uses its own: http://192.168.1.20/live.m3u8');
    act(() => button("Use the account's").click());

    expect(localStorage.getItem('iengineer.camera.stream-url')).toBeNull();
    expect(host.textContent).not.toContain('This browser uses its own');
  });

  it('says nothing about this browser when it has no URL of its own', () => {
    mount();

    expect(host.textContent).not.toContain('This browser uses its own');
  });
});
