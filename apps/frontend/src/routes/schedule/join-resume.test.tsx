import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetJoin, JOIN_KEY, JoinResume, rememberJoin, resumePath } from './join-resume';

const nav = vi.hoisted(() => ({ route: vi.fn(), path: '/' }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: nav.path, query: {} }),
}));

describe('join resume', () => {
  beforeEach(() => {
    sessionStorage.clear();
    nav.route.mockReset();
    nav.path = '/';
  });

  it('remembers and forgets the token', () => {
    rememberJoin('abc');
    expect(sessionStorage.getItem(JOIN_KEY)).toBe('abc');
    forgetJoin();
    expect(sessionStorage.getItem(JOIN_KEY)).toBe(null);
  });

  it('resumes the join anywhere but on a join page', () => {
    expect(resumePath('/')).toBe(null);
    rememberJoin('a b');
    expect(resumePath('/')).toBe('/schedule/join/a%20b');
    expect(resumePath('/schedule/join/a%20b')).toBe(null);
  });

  it('carries on when storage refuses', () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    expect(() => rememberJoin('abc', refusing)).not.toThrow();
    expect(() => forgetJoin(refusing)).not.toThrow();
    expect(resumePath('/', refusing)).toBe(null);
  });

  describe('JoinResume', () => {
    let host: HTMLDivElement;
    beforeEach(() => {
      host = document.createElement('div');
    });
    afterEach(() => render(null, host));

    it('goes back to a waiting join after sign-in', () => {
      rememberJoin('abc');
      act(() => render(<JoinResume />, host));
      expect(nav.route).toHaveBeenCalledWith('/schedule/join/abc', true);
    });

    it('stays put with nothing waiting', () => {
      act(() => render(<JoinResume />, host));
      expect(nav.route).not.toHaveBeenCalled();
    });
  });
});
