import { Response, Router, Request, NextFunction } from "express";
import passport from "passport";
import {
  COOKIE_STRATEGY_NAME,
  endSession,
  isAuthConfigured,
  OIDC_STRATEGY_NAME
} from "../entities/auth-strategies.js";
import type { UserDTO } from "../dto/users.dto.js";

/** The request's user from the cookie strategy, or undefined; never fails the request. */
function identifyUser(req: Request, res: Response, next: NextFunction): Promise<UserDTO | undefined> {
  return new Promise((resolve) => {
    passport.authenticate(COOKIE_STRATEGY_NAME, { session: false }, (err: unknown, user: UserDTO | false) =>
      resolve(err || !user ? undefined : user)
    )(req, res, next);
  });
}

export interface LogoutDeps {
  isAuthConfigured: () => boolean;
  identifyUser: (req: Request, res: Response, next: NextFunction) => Promise<UserDTO | undefined>;
  endSession: (req: Request, res: Response) => Promise<string>;
}

/**
 * Ends the session, then closes every socket the user has open, so a subscription cannot outlive the session. The
 * user is identified before the session ends, while the cookies still say who it is.
 */
export function createLogoutHandler(deps: LogoutDeps = { isAuthConfigured, identifyUser, endSession }) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = deps.isAuthConfigured() ? await deps.identifyUser(req, res, next) : undefined;
    const target = await deps.endSession(req, res);

    if (user) {
      req.app.wss.disconnectUser(user.sub);
    } else {
      req.logger.debug('Logout without an identified user; no sockets closed');
    }

    res.redirect(target);
  };
}


export const AuthRouter = Router();

AuthRouter.get('/login', passport.authenticate(OIDC_STRATEGY_NAME, { session: false }));

AuthRouter.get('/logout', createLogoutHandler());

AuthRouter.get(
  '/code',
  passport.authenticate(OIDC_STRATEGY_NAME, { session: false, failureRedirect: '/?login=failed' }),
  function(req: Request, res: Response) {
    const redirect = req.app.config.get('auth.redirectUrl', '/');

    res.redirect(redirect)
  }
)

// passport responds 401 itself when there is no valid session.
AuthRouter.get(
  '/me',
  passport.authenticate(COOKIE_STRATEGY_NAME, { session: false }),
  (req: Request, res: Response) => {
    res.json(req.user);
  }
);
