import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RaceControl } from './race-control';

const loc = vi.hoisted(() => ({ query: { view: 'spotter' } as Record<string, string>, route: vi.fn() }));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/race-control', query: loc.query, route: loc.route }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({ subHeader, fill, children }: { subHeader?: ComponentChildren; fill?: boolean; children?: ComponentChildren }) => (
    <div data-fill={String(Boolean(fill))}>
      {subHeader}
      {children}
    </div>
  ),
}));
vi.mock('@/services/race-control.service', async () => {
  const { signal } = await import('@preact/signals');
  const loading = { data: null, status: 'loading', error: null, receivedAt: null };
  return { useDashboard: () => signal(loading), useRaceState: () => signal(loading) };
});
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  return { useCurrentUser: () => signal(null) };
});
vi.mock('./driver-view', () => ({ DriverView: () => <p>driver view</p> }));
vi.mock('./spotter-view', () => ({ SpotterView: () => <p>spotter view</p> }));
vi.mock('./camera-drawer', () => ({
  CameraDrawer: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <div role="dialog" aria-label="Camera">
        <button type="button" onClick={onClose}>
          close
        </button>
      </div>
    ) : null,
}));

describe('RaceControl camera button', () => {
  const host = document.createElement('div');

  beforeEach(() => {
    document.body.appendChild(host);
    loc.query = { view: 'spotter' };
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  const cameraButton = () =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Camera') as HTMLButtonElement | undefined;
  const viewButton = (name: string) =>
    [...host.querySelectorAll('[aria-label="View"] button')].find((b) => b.textContent === name) as HTMLButtonElement;
  const drawer = () => host.querySelector('[role="dialog"][aria-label="Camera"]');

  it('shows the Camera button on the Spotter view only', () => {
    act(() => render(<RaceControl />, host));
    expect(cameraButton()).toBeDefined();

    loc.query = { view: 'driver' };
    render(null, host);
    act(() => render(<RaceControl />, host));
    expect(cameraButton()).toBeUndefined();
  });

  it('opens and closes the drawer, marking the button expanded', () => {
    act(() => render(<RaceControl />, host));
    expect(drawer()).toBeNull();

    act(() => cameraButton()!.click());
    expect(drawer()).not.toBeNull();
    expect(cameraButton()!.getAttribute('aria-expanded')).toBe('true');

    act(() => cameraButton()!.click());
    expect(drawer()).toBeNull();
    expect(cameraButton()!.getAttribute('aria-expanded')).toBe('false');
  });

  it('returns focus to the button when the drawer closes itself', () => {
    act(() => render(<RaceControl />, host));
    act(() => cameraButton()!.click());
    act(() => (drawer()!.querySelector('button') as HTMLButtonElement).click());
    expect(drawer()).toBeNull();
    expect(document.activeElement).toBe(cameraButton());
  });

  it('closes the drawer when switching to the Driver view', () => {
    act(() => render(<RaceControl />, host));
    act(() => cameraButton()!.click());
    act(() => viewButton('Driver').click());
    expect(drawer()).toBeNull();
    expect(cameraButton()).toBeUndefined();
  });

  it('fills the content area on the Spotter view only', () => {
    act(() => render(<RaceControl />, host));
    expect(host.querySelector('[data-fill]')?.getAttribute('data-fill')).toBe('true');
    act(() => viewButton('Driver').click());
    expect(host.querySelector('[data-fill]')?.getAttribute('data-fill')).toBe('false');
  });
});
