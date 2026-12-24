import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, UnauthorizedError } from '@/services/api';
import { JoinPage } from './join-page';

const nav = vi.hoisted(() => ({
  route: vi.fn(),
  params: { token: 'tok' } as Record<string, string>,
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/schedule/join/tok', query: {} }),
  useRoute: () => ({ params: nav.params, path: '', query: {} }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({ children }: { children?: ComponentChildren }) => <main>{children}</main>,
}));

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('JoinPage', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    nav.route.mockReset();
  });

  afterEach(() => render(null, host));

  const mount = async (join: (token: string) => Promise<{ id: number }>) => {
    await act(() => render(<JoinPage join={join} />, host));
    await settle();
  };

  it('opens the schedule once joined', async () => {
    await mount(vi.fn().mockResolvedValue({ id: 4 }));
    expect(nav.route).toHaveBeenCalledWith('/schedule/4', true);
  });

  it('shows no error while the browser goes to sign in', async () => {
    await mount(vi.fn().mockRejectedValue(new UnauthorizedError()));
    expect(host.querySelector('[role="alert"]')).toBe(null);
  });

  it('says a link opens no schedule', async () => {
    await mount(vi.fn().mockRejectedValue(new ApiError(404, 'Not found', 'not_found')));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("doesn't open a schedule");
  });

  it('says a finished race takes nobody new', async () => {
    const finished = new ApiError(
      409,
      'Conflict',
      'read_only',
      'This race has finished, so nobody new can join',
    );
    await mount(vi.fn().mockRejectedValue(finished));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'This race has finished, so nobody new can join',
    );
  });
});
