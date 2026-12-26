import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isCurrent, sections } from '@/sections';
import { StreamControlLayout, StreamControlRedirect } from './stream-control';

const nav = vi.hoisted(() => ({ route: vi.fn() }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/stream-control', query: {} }),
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
      <header>{subHeader}</header>
      <main>{children}</main>
    </div>
  ),
}));

describe('Stream Control', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    nav.route.mockClear();
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const links = () =>
    [...host.querySelectorAll('nav[aria-label="Stream Control"] a')].map((a) => ({
      text: a.textContent,
      href: a.getAttribute('href'),
      current: a.getAttribute('aria-current'),
    }));

  it('opens Overview from /stream-control, replacing the history entry', () => {
    act(() => render(<StreamControlRedirect />, host));
    expect(nav.route).toHaveBeenCalledWith('/stream-control/overview', true);
  });

  it('links Overview, Overlays, Styles and Broadcast in the sub-header, marking the current page', () => {
    act(() => render(<StreamControlLayout page="styles" />, host));
    expect(links()).toEqual([
      { text: 'Overview', href: '/stream-control/overview', current: null },
      { text: 'Overlays', href: '/stream-control/overlays', current: null },
      { text: 'Styles', href: '/stream-control/styles', current: 'page' },
      { text: 'Broadcast', href: '/stream-control/broadcast', current: null },
    ]);
  });

  it("puts the page's actions in the sub-header", () => {
    act(() =>
      render(
        <StreamControlLayout page="overview" actions={<button type="button">Save</button>} />,
        host,
      ),
    );
    expect(host.querySelector('header button')?.textContent).toBe('Save');
  });

  it('names the page for screen readers', () => {
    act(() => render(<StreamControlLayout page="overlays" />, host));
    expect(host.querySelector('h1')?.textContent).toBe('Stream Control · Overlays');
  });

  it("marks the header's Stream entry current on every page", () => {
    const stream = sections.find((s) => s.path === '/stream-control')!;
    expect(isCurrent(stream, '/stream-control/overview')).toBe(true);
    expect(isCurrent(stream, '/stream-control/overlays')).toBe(true);
    expect(isCurrent(stream, '/stream-control/styles/hex')).toBe(true);
  });
});
