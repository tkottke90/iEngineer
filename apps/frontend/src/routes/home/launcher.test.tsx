import type { Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { sections } from '@/sections';
import { Launcher } from './launcher';

const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  current.user = signal<User | null>(null);
  return { useCurrentUser: () => current.user };
});

describe('Launcher', () => {
  const host = document.createElement('div');

  beforeEach(() => {
    current.user.value = null;
  });

  afterEach(() => act(() => render(null, host)));

  it('links every section with its icon', () => {
    render(<Launcher />, host);
    const links = [...host.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(sections.map((s) => s.path));
    // An icon renders empty when it binds to a second copy of Preact (vite.config.ts `dedupe`).
    for (const link of links) expect(link.querySelector('svg')).not.toBeNull();
  });

  it('leaves out Stream Control when the user turned streaming off', () => {
    current.user.value = new User({
      sub: 's',
      displayName: 'Jane',
      email: null,
      preferences: { streaming: { enabled: false } },
    });
    act(() => render(<Launcher />, host));

    expect([...host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).not.toContain(
      '/stream-control',
    );
  });
});
