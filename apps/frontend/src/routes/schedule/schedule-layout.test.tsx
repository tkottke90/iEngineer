import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleLayout } from './schedule-layout';

vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <>
      <header data-testid="sub-header">{subHeader}</header>
      <main>{children}</main>
    </>
  ),
}));

describe('ScheduleLayout', () => {
  let host: HTMLDivElement;
  const sub = () => host.querySelector('[data-testid="sub-header"]')!;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('shows the breadcrumb, the tag and the actions in the sub-header', async () => {
    await act(() =>
      render(
        <ScheduleLayout
          crumbs={[{ label: 'Schedules', href: '/schedule' }, { label: 'Daytona 24' }]}
          tag={{ label: 'Signup open', state: 'on' }}
          actions={<button type="button">Copy</button>}
        >
          <p>content</p>
        </ScheduleLayout>,
        host,
      ),
    );
    const crumbs = sub().querySelector('nav[aria-label="Breadcrumb"]')!;
    expect(crumbs.textContent).toBe('Schedules/Daytona 24');
    expect(crumbs.querySelector('a')?.getAttribute('href')).toBe('/schedule');
    expect(crumbs.querySelector('[aria-current="page"]')?.textContent).toBe('Daytona 24');
    expect(sub().querySelector('.ht-tag')?.getAttribute('data-state')).toBe('on');
    expect(sub().querySelector('button')?.textContent).toBe('Copy');
    expect(host.querySelector('main h1.sr-only')?.textContent).toBe('Daytona 24');
    expect(host.querySelector('main p')?.textContent).toBe('content');
  });

  it('keeps a lone ancestor crumb a link, with no current page', async () => {
    await act(() =>
      render(<ScheduleLayout crumbs={[{ label: 'Schedules', href: '/schedule' }]} />, host),
    );
    expect(sub().querySelector('nav a')?.textContent).toBe('Schedules');
    expect(sub().querySelector('[aria-current]')).toBe(null);
    expect(sub().querySelector('.ht-tag')).toBe(null);
  });
});
