import { describe, expect, it, vi } from 'vitest';
import { checkSession, isPageRequest } from './auth-gate';

function request(url: string, accept = 'text/html,application/xhtml+xml', method = 'GET') {
  return { method, url, headers: { accept } };
}

describe('isPageRequest', () => {
  it('gates page loads', () => {
    expect(isPageRequest(request('/'))).toBe(true);
    expect(isPageRequest(request('/race-control?x=1'))).toBe(true);
  });

  it('leaves API calls, modules and assets alone', () => {
    expect(isPageRequest(request('/api/v1/dashboard'))).toBe(false);
    expect(isPageRequest(request('/@vite/client'))).toBe(false);
    expect(isPageRequest(request('/src/main.tsx'))).toBe(false);
    expect(isPageRequest(request('/favicon.ico'))).toBe(false);
  });

  it('leaves overlays alone: OBS loads them without a session', () => {
    expect(
      isPageRequest(request('/o/c42420ccd3e822c6/wsu-driver-tag/xWM2m8EJunUxNd-pZ4MLuA/')),
    ).toBe(false);
    expect(isPageRequest(request('/o/_preview/0123456789abcdef/'))).toBe(false);
  });

  it('still gates an app page whose name starts with o', () => {
    expect(isPageRequest(request('/overview'))).toBe(true);
  });

  it('leaves requests that do not want HTML alone', () => {
    expect(isPageRequest(request('/', 'application/json'))).toBe(false);
    expect(isPageRequest(request('/', 'text/html', 'POST'))).toBe(false);
  });
});

function answer(status: number, setCookies: string[] = []) {
  const headers = new Headers();
  for (const c of setCookies) headers.append('set-cookie', c);
  return vi
    .fn<typeof fetch>()
    .mockResolvedValue({ status, ok: status >= 200 && status < 300, headers } as Response);
}

describe('checkSession', () => {
  it('asks the server with the browser cookie', async () => {
    const fetchImpl = answer(200);
    await checkSession('http://localhost:3000', 'access=abc', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL('http://localhost:3000/api/v1/auth/me'),
      expect.objectContaining({ headers: { cookie: 'access=abc' } }),
    );
  });

  it('is signed in on a 200, passing on refreshed cookies', async () => {
    const check = await checkSession(
      'http://localhost:3000',
      'x',
      answer(200, ['access=new; Path=/']),
    );
    expect(check).toEqual({ signedIn: true, setCookies: ['access=new; Path=/'] });
  });

  it('is signed out on a 401', async () => {
    expect(await checkSession('http://localhost:3000', undefined, answer(401))).toEqual({
      signedIn: false,
      setCookies: [],
    });
  });

  it('cannot say when the server errors or is down', async () => {
    expect((await checkSession('http://localhost:3000', 'x', answer(500))).signedIn).toBeNull();
    const down = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    expect((await checkSession('http://localhost:3000', 'x', down)).signedIn).toBeNull();
  });
});
