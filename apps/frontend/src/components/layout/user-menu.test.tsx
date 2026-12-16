import type { Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';

const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  current.user = signal<User | null>(null);
  return {
    LOGOUT_URL: '/api/v1/auth/logout',
    useCurrentUser: () => current.user,
    refreshCurrentUser: vi.fn().mockResolvedValue(undefined),
    iracingActions: { accept: vi.fn(), unlink: vi.fn(), dismiss: vi.fn() },
  };
});

const service = await import('@/services/user.service');

const { UserMenu } = await import('./user-menu');

describe('UserMenu', () => {
  const host = document.createElement('div');

  afterEach(() => {
    render(null, host);
    current.user.value = null;
  });

  function mount() {
    act(() => render(<UserMenu />, host));
  }

  it('shows the avatar and short name of the signed-in user', () => {
    current.user.value = new User({ sub: 's', displayName: 'Thomas Kottke', email: 't@example.com' });
    mount();
    const button = host.querySelector('button')!;
    expect(button.querySelector('.ht-avatar')?.textContent).toBe('T');
    expect(button.textContent).toContain('T. Kottke');
    expect(button.getAttribute('aria-label')).toBe('Account menu for Thomas Kottke');
    expect(button.getAttribute('popovertarget')).toBe('user-menu');
  });

  it("shows the user's iRacing account in the menu", () => {
    current.user.value = new User({
      sub: 's',
      displayName: 'Thomas Kottke',
      email: null,
      iracingId: '123456',
      iracingName: 'Thomas Kottke',
    });
    mount();
    expect(host.querySelector('#user-menu')?.textContent).toContain('Thomas Kottke · 123456');
  });

  it('fetches the user again when the menu is opened', () => {
    current.user.value = new User({ sub: 's', displayName: 'Thomas Kottke', email: null });
    mount();
    act(() => host.querySelector('button')!.click());
    expect(service.refreshCurrentUser).toHaveBeenCalled();
  });

  it('marks the avatar and says why when an iRacing account is waiting', () => {
    current.user.value = new User({
      sub: 's',
      displayName: 'Thomas Kottke',
      email: null,
      iracingPending: { id: '2000', name: null, reason: 'different' },
    });
    mount();
    expect(host.querySelector('[data-testid="iracing-attention"]')).not.toBeNull();
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Account menu for Thomas Kottke, an iRacing account is waiting to be linked',
    );
  });

  it('leaves the avatar unmarked with nothing waiting', () => {
    current.user.value = new User({ sub: 's', displayName: 'Thomas Kottke', email: null, iracingId: '123456' });
    mount();
    expect(host.querySelector('[data-testid="iracing-attention"]')).toBeNull();
  });

  it('asks before unlinking, then unlinks', async () => {
    vi.mocked(service.iracingActions.unlink).mockResolvedValue(undefined as never);
    current.user.value = new User({ sub: 's', displayName: 'Thomas Kottke', email: null, iracingId: '123456' });
    document.body.append(host);
    mount();
    const unlink = [...host.querySelectorAll('#user-menu button')].find((b) => b.textContent === 'Unlink')!;
    act(() => (unlink as HTMLButtonElement).click());
    const dialog = host.querySelector('dialog[open]')!;
    expect(dialog.getAttribute('aria-label')).toBe('Unlink your iRacing account?');
    expect(service.iracingActions.unlink).not.toHaveBeenCalled();
    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Unlink')!;
    await act(async () => {
      confirm.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(service.iracingActions.unlink).toHaveBeenCalledOnce();
    expect(host.querySelector('dialog[open]')).toBeNull();
    host.remove();
  });

  it('offers Preferences and Log out', () => {
    mount();
    const links = [...host.querySelectorAll('#user-menu a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['Preferences', '/preferences'],
      ['Log out', '/api/v1/auth/logout'],
    ]);
  });

  it('shows a blank avatar until the user is known', () => {
    mount();
    expect(host.querySelector('.ht-avatar')?.textContent).toBe('');
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Account menu');
  });
});
