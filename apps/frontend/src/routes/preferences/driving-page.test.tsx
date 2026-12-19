import '@tkottke90/theme-hexagon-tactical';
import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { ApiError } from '@/services/api';

const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
const account = vi.hoisted(() => ({ rename: vi.fn(), setPreferences: vi.fn() }));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/preferences/driving', query: {}, route: vi.fn() }),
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

const { DrivingPage } = await import('./driving-page');

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe('DrivingPage', () => {
  let host: HTMLDivElement;
  const hour = (label: string) =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="Preferred hours"] [aria-label="${label}"]`,
    )!;
  const mount = () => act(() => render(<DrivingPage />, host));

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    account.setPreferences.mockReset();
    current.user.value = new User({
      sub: 's',
      displayName: 'Jane',
      email: null,
      preferences: { driving: { preferredHours: [7], timeZone: ZONE, targetStints: 3 } },
    });
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    vi.useRealTimers();
  });

  it('shows the saved set under its own tab', async () => {
    await mount();
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Driving');
    expect(hour('07:00').getAttribute('aria-pressed')).toBe('true');
    expect(hour('08:00').getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelector<HTMLInputElement>('[aria-label="Target stints"]')?.value).toBe('3');
    expect(host.textContent).toContain(ZONE);
  });

  it('saves the whole set once the hour taps stop', async () => {
    account.setPreferences.mockResolvedValue(undefined);
    await mount();
    vi.useFakeTimers();
    act(() => hour('08:00').click());
    act(() => hour('09:00').click());
    act(() => hour('07:00').click());
    expect(account.setPreferences).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(account.setPreferences.mock.calls).toEqual([
      [{ driving: { preferredHours: [8, 9], timeZone: ZONE, targetStints: 3 } }],
    ]);
  });

  it('puts the saved set back and says why when the save is refused', async () => {
    account.setPreferences.mockRejectedValue(
      new ApiError(400, 'Bad request', 'invalid', 'Must be a time zone'),
    );
    await mount();
    vi.useFakeTimers();
    act(() => hour('08:00').click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    vi.useRealTimers();
    await act(async () => await new Promise((r) => setTimeout(r, 0)));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Must be a time zone');
    expect(hour('08:00').getAttribute('aria-pressed')).toBe('false');
  });
});
