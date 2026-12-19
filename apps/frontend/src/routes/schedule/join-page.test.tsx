import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, UnauthorizedError } from '@/services/api';
import { JOIN_KEY } from './join-resume';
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
    sessionStorage.clear();
  });

  afterEach(() => render(null, host));

  const mount = async (join: (token: string) => Promise<{ id: number }>) => {
    await act(() => render(<JoinPage join={join} />, host));
    await settle();
  };

  it('saves the token before asking the server', async () => {
    let seen: string | null = null;
    const join = vi.fn(() => {
      seen = sessionStorage.getItem(JOIN_KEY);
      return new Promise<{ id: number }>(() => {});
    });
    await mount(join);
    expect(join).toHaveBeenCalledWith('tok');
    expect(seen).toBe('tok');
  });

  it('opens the schedule and forgets the token once joined', async () => {
    await mount(vi.fn().mockResolvedValue({ id: 4 }));
    expect(nav.route).toHaveBeenCalledWith('/schedule/4', true);
    expect(sessionStorage.getItem(JOIN_KEY)).toBe(null);
  });

  it('keeps the token while the browser goes to sign in', async () => {
    await mount(vi.fn().mockRejectedValue(new UnauthorizedError()));
    expect(sessionStorage.getItem(JOIN_KEY)).toBe('tok');
    expect(host.querySelector('[role="alert"]')).toBe(null);
  });

  it('says a link opens no schedule, and forgets it', async () => {
    await mount(vi.fn().mockRejectedValue(new ApiError(404, 'Not found', 'not_found')));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("doesn't open a schedule");
    expect(sessionStorage.getItem(JOIN_KEY)).toBe(null);
  });

  it('says a finished race takes nobody new, and forgets the link', async () => {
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
    expect(sessionStorage.getItem(JOIN_KEY)).toBe(null);
  });
});
