import type { RequestHandler } from 'express';
import passport from 'passport';
import { COOKIE_STRATEGY_NAME, isAuthConfigured } from '../entities/auth-strategies.js';

export interface RequireUserDeps {
  isAuthConfigured: () => boolean;
  authenticate: RequestHandler;
}

/**
 * Lets the request through only with a signed-in user (`req.user`). With auth unconfigured there is no cookie strategy
 * to ask, so it answers 401 itself rather than letting passport fail with an unknown strategy.
 */
export function createRequireUser(
  deps: RequireUserDeps = {
    isAuthConfigured,
    authenticate: (req, res, next) =>
      passport.authenticate(COOKIE_STRATEGY_NAME, { session: false })(req, res, next),
  },
): RequestHandler {
  return (req, res, next) => {
    if (!deps.isAuthConfigured()) {
      res.status(401).json({ message: 'Sign in required' });
      return;
    }

    deps.authenticate(req, res, next);
  };
}

export const requireUser = createRequireUser();
