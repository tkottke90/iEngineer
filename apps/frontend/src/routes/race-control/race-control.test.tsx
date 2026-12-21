import type { Signal } from '@preact/signals';
import { User } from '@/models/user.model';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RaceControl } from './race-control';

const loc = vi.hoisted(() => ({
  query: { view: 'spotter' } as Record<string, string>,
  route: vi.fn(),
}));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/race-control', query: loc.query, route: loc.route }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    fill,
    children,
  }: {
    subHeader?: ComponentChildren;
    fill?: boolean;
    children?: ComponentChildren;
  }) => (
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
const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  current.user = signal<User | null>(null);
  return { useCurrentUser: () => current.user };
});
vi.mock('./driver-view', () => ({ DriverView: () => <p>driver view</p> }));
vi.mock('./spotter-view', () => ({ SpotterView: () => <p>spotter view</p> }));
vi.mock('./car-picker', () => ({ CarPicker: () => <p>car picker</p> }));
vi.mock('./schedule-view/schedule-view', () => ({
  ScheduleView: ({ scheduleId }: { scheduleId: number | null }) => (
    <p>schedule view {String(scheduleId)}</p>
  ),
}));
vi.mock('./insights-drawer', () => ({
  InsightsDrawer: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <dialog open aria-label="Insights">
        <button type="button" onClick={onClose}>
          close
        </button>
      </dialog>
    ) : null,
}));
vi.mock('./camera-drawer', () => ({
  CameraDrawer: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <dialog open aria-label="Camera">
        <button type="button" onClick={onClose}>
          close
        </button>
      </dialog>
    ) : null,
}));

describe('RaceControl camera button', () => {
  const host = document.createElement('div');

  beforeEach(() => {
    document.body.appendChild(host);
    loc.query = { view: 'spotter' };
    current.user.value = null;
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const cameraButton = () =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Camera') as
      | HTMLButtonElement
      | undefined;
  const viewButton = (name: string) =>
    [...host.querySelectorAll('[aria-label="View"] button')].find(
      (b) => b.textContent === name,
    ) as HTMLButtonElement;
  const drawer = () => host.querySelector('dialog[aria-label="Camera"]');

  it('shows the Camera button on the Spotter view only', () => {
    act(() => render(<RaceControl />, host));
    expect(cameraButton()).toBeDefined();

    loc.query = { view: 'driver' };
    act(() => render(null, host));
    act(() => render(<RaceControl />, host));
    expect(cameraButton()).toBeUndefined();
  });

  it('has no Camera button or drawer when the user turned streaming off', () => {
    current.user.value = new User({
      sub: 's',
      displayName: 'Jane',
      email: null,
      preferences: { streaming: { enabled: false } },
    });
    act(() => render(<RaceControl />, host));

    expect(cameraButton()).toBeUndefined();
    expect(drawer()).toBeNull();
  });

  it('keeps the Camera button when the user has streaming on', () => {
    current.user.value = new User({
      sub: 's',
      displayName: 'Jane',
      email: null,
      preferences: { streaming: { enabled: true } },
    });
    act(() => render(<RaceControl />, host));

    expect(cameraButton()).toBeDefined();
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

  it('shows the Schedule view from the URL and by hand, without Camera or filling the area', () => {
    loc.query = { view: 'schedule' };
    act(() => render(<RaceControl />, host));
    expect(host.textContent).toContain('schedule view null');
    // The car picker steers only the Driver and Spotter feeds.
    expect(host.textContent).not.toContain('car picker');
    expect(viewButton('Schedule').getAttribute('aria-pressed')).toBe('true');
    expect(cameraButton()).toBeUndefined();
    expect(host.querySelector('[data-fill]')?.getAttribute('data-fill')).toBe('false');
    act(() => viewButton('Driver').click());
    expect(host.textContent).toContain('driver view');
    expect(host.textContent).toContain('car picker');
    act(() => viewButton('Schedule').click());
    expect(loc.route).toHaveBeenLastCalledWith('/race-control?view=schedule', true);
  });

  describe('the Insights drawer', () => {
    const insightsButton = () =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Insights') as
        | HTMLButtonElement
        | undefined;
    const insights = () => host.querySelector('dialog[aria-label="Insights"]');

    it('shows the Insights button on the Spotter view only', () => {
      act(() => render(<RaceControl />, host));
      expect(insightsButton()?.getAttribute('aria-controls')).toBe('insights-drawer');

      loc.query = { view: 'driver' };
      act(() => render(null, host));
      act(() => render(<RaceControl />, host));
      expect(insightsButton()).toBeUndefined();
    });

    it('opens one drawer at a time', () => {
      act(() => render(<RaceControl />, host));
      act(() => cameraButton()!.click());
      act(() => insightsButton()!.click());
      expect(insights()).not.toBeNull();
      expect(drawer()).toBeNull();
      expect(insightsButton()!.getAttribute('aria-expanded')).toBe('true');

      act(() => cameraButton()!.click());
      expect(drawer()).not.toBeNull();
      expect(insights()).toBeNull();
    });

    it('returns focus to the button when the drawer closes itself', () => {
      act(() => render(<RaceControl />, host));
      act(() => insightsButton()!.click());
      act(() => (insights()!.querySelector('button') as HTMLButtonElement).click());
      expect(insights()).toBeNull();
      expect(document.activeElement).toBe(insightsButton());
    });

    it('closes when switching to the Driver view', () => {
      act(() => render(<RaceControl />, host));
      act(() => insightsButton()!.click());
      act(() => viewButton('Driver').click());
      expect(insights()).toBeNull();
    });
  });
});
