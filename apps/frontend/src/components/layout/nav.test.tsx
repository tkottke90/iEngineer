import type { Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';

const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
vi.mock('preact-iso', () => ({ useLocation: () => ({ path: '/', query: {}, route: vi.fn() }) }));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  current.user = signal<User | null>(null);
  return { useCurrentUser: () => current.user };
});
// The header's status tags and menu have their own tests; here only the section links matter.
vi.mock('./user-menu', () => ({ UserMenu: () => null }));
vi.mock('@/services/race-control.service', async () => {
  const { signal } = await import('@preact/signals');
  return { useDashboard: () => signal({ data: null }) };
});

const { Header } = await import('./header');
const { TabBar } = await import('./tab-bar');

const OFF = {
  sub: 's',
  displayName: 'Jane',
  email: null,
  preferences: { streaming: { enabled: false } },
};

describe.each([
  ['Header', Header],
  ['TabBar', TabBar],
] as const)('%s section links', (_name, Nav) => {
  const host = document.createElement('div');
  const links = () =>
    [...host.querySelectorAll('nav[aria-label="Sections"] a')].map((a) => a.getAttribute('href'));

  beforeEach(() => {
    current.user.value = null;
  });

  afterEach(() => act(() => render(null, host)));

  it('links every section', () => {
    act(() => render(<Nav />, host));

    expect(links()).toEqual([
      '/',
      '/race-control',
      '/stream-control',
      '/data-explorer',
      '/schedule',
    ]);
  });

  it('leaves out Stream Control when the user turned streaming off', () => {
    current.user.value = new User(OFF);
    act(() => render(<Nav />, host));

    expect(links()).toEqual(['/', '/race-control', '/data-explorer', '/schedule']);
  });
});
