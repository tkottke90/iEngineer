import type { Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';

const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  current.user = signal<User | null>(null);
  return { LOGOUT_URL: '/api/v1/auth/logout', useCurrentUser: () => current.user };
});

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

  it("shows the user's iRacing ID, or - when none is configured", () => {
    current.user.value = new User({ sub: 's', displayName: 'Thomas Kottke', email: null, iracingId: '123456' });
    mount();
    expect(host.querySelector('#user-menu')?.textContent).toContain('iRacing ID123456');

    current.user.value = new User({ sub: 's', displayName: 'Thomas Kottke', email: null, iracingId: null });
    mount();
    expect(host.querySelector('#user-menu')?.textContent).toContain('iRacing ID-');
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
