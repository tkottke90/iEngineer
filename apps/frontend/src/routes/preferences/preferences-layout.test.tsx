import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreferencesLayout, PreferencesRedirect } from './preferences-layout';

const loc = vi.hoisted(() => ({ route: vi.fn() }));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/preferences', query: {}, route: loc.route }),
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

describe('PreferencesLayout', () => {
  const host = document.createElement('div');
  afterEach(() => act(() => render(null, host)));

  it('links each tab, marking the current one', () => {
    act(() => render(<PreferencesLayout page="streaming">body</PreferencesLayout>, host));
    const links = [...host.querySelectorAll('nav[aria-label="Preferences"] a')];

    expect(
      links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]),
    ).toEqual([
      ['General', '/preferences/general', null],
      ['Streaming', '/preferences/streaming', 'page'],
      ['Driving', '/preferences/driving', null],
      ['Discord', '/preferences/discord', null],
      ['Agents', '/preferences/agents', null],
    ]);
    expect(host.querySelector('h1')?.textContent).toBe('Preferences · Streaming');
  });
});

describe('PreferencesRedirect', () => {
  const host = document.createElement('div');
  afterEach(() => act(() => render(null, host)));

  it('opens General, replacing the history entry', () => {
    act(() => render(<PreferencesRedirect />, host));

    expect(loc.route).toHaveBeenCalledWith('/preferences/general', true);
  });
});
