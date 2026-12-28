import { describe, expect, it } from 'vitest';
import { CLIENT_ROUTES } from './app';

describe('CLIENT_ROUTES', () => {
  it('routes app pages in the browser', () => {
    for (const path of ['/', '/race-control', '/preferences', '/apiary'])
      expect(CLIENT_ROUTES.test(path)).toBe(true);
  });

  it('leaves server pages under /api to the browser', () => {
    for (const path of ['/api', '/api/v1/auth/logout', '/api/v1/auth/login', '/mcp'])
      expect(CLIENT_ROUTES.test(path)).toBe(false);
  });
});
