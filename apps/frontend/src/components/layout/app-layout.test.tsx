import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from './app-layout';

vi.mock('./header', () => ({ Header: () => <header /> }));
vi.mock('./tab-bar', () => ({ TabBar: () => <nav /> }));

describe('AppLayout', () => {
  const host = document.createElement('div');
  afterEach(() => act(() => render(null, host)));

  const wrapper = () => host.querySelector('main > div');

  it('lets the page take the full content height from lg when it fills', () => {
    render(<AppLayout fill>page</AppLayout>, host);
    expect(wrapper()?.classList.contains('lg:h-full')).toBe(true);
  });

  it('leaves the page its own height otherwise', () => {
    render(<AppLayout>page</AppLayout>, host);
    expect(wrapper()?.classList.contains('lg:h-full')).toBe(false);
  });

  it('keeps the content area scrollable as the fallback', () => {
    render(<AppLayout fill>page</AppLayout>, host);
    expect(host.querySelector('main')?.classList.contains('overflow-y-auto')).toBe(true);
  });
});
