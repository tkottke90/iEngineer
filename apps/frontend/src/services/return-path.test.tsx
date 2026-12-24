import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReturnAfterSignIn } from '@/components/return-after-sign-in';
import { rememberPath, RETURN_KEY, takeReturnPath } from './return-path';

const nav = vi.hoisted(() => ({ route: vi.fn(), path: '/' }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: nav.path, query: {} }),
}));

const MINUTE = 60_000;

describe('return path', () => {
  beforeEach(() => {
    sessionStorage.clear();
    nav.route.mockReset();
    nav.path = '/';
    history.replaceState(null, '', '/');
  });

  it('gives a saved path back once, query and all', () => {
    rememberPath('/race-control?view=schedule');
    expect(takeReturnPath()).toBe('/race-control?view=schedule');
    expect(takeReturnPath()).toBe(null);
  });

  it('forgets a path saved ten minutes ago', () => {
    rememberPath('/schedule/4', 0);
    expect(takeReturnPath(10 * MINUTE)).toBe(null);
    expect(sessionStorage.getItem(RETURN_KEY)).toBe(null);
  });

  it.each(['//evil.test/x', '/\\evil.test', 'https://evil.test/', '/api/v1/auth/logout'])(
    'does not follow %s',
    (path) => {
      rememberPath(path);
      expect(takeReturnPath()).toBe(null);
    },
  );

  it.each(['not json', 'null', '{"path":4,"at":0}'])('ignores a stored %s', (stored) => {
    sessionStorage.setItem(RETURN_KEY, stored);
    expect(takeReturnPath(0)).toBe(null);
  });

  it('carries on when storage refuses', () => {
    const deny = () => {
      throw new Error('denied');
    };
    const refusing = { getItem: deny, setItem: deny, removeItem: deny } as unknown as Storage;
    expect(() => rememberPath('/schedule', 0, refusing)).not.toThrow();
    expect(takeReturnPath(0, refusing)).toBe(null);
  });

  describe('ReturnAfterSignIn', () => {
    let host: HTMLDivElement;
    beforeEach(() => {
      host = document.createElement('div');
    });
    afterEach(() => render(null, host));
    const mount = () => act(() => render(<ReturnAfterSignIn />, host));

    it('goes back to the saved page when sign-in lands on the root', () => {
      rememberPath('/schedule/4');
      mount();
      expect(nav.route).toHaveBeenCalledWith('/schedule/4', true);
    });

    it('leaves a page the user opened alone', () => {
      rememberPath('/schedule/4');
      nav.path = '/data-explorer';
      mount();
      expect(nav.route).not.toHaveBeenCalled();
    });

    it('keeps the page for another try after a failed sign-in', () => {
      rememberPath('/schedule/4');
      history.replaceState(null, '', '/?login=failed');
      mount();
      expect(nav.route).not.toHaveBeenCalled();
      expect(takeReturnPath()).toBe('/schedule/4');
    });
  });
});
